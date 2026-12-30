/**
 * Moteur journalier : fonctions pures, sans React, sans horloge système, sans Math.random().
 *
 * Une journée est une suite d'étapes `(state, config) => state` exécutées dans l'ordre de
 * DAY_PIPELINE. L'ordre compte : on encaisse les clients avant de payer les dettes, et la
 * réserve fiscale est recalculée après tous les mouvements.
 */
import type { Cents, GameState, Invoice, IsoDate, LawConfig, MonthlyMetrics, RandomEvent } from "../types/game";
import { updateAssets } from "./assets";
import { chargeOverdraftInterest, decideCreditApplication, payLoanInstalments } from "./banking";
import { computeDirectorPayslip, computePayrollRun, indexEmployee, scheduledIndexationRate } from "./belgianPayroll";
import {
  computeCorporateTax,
  computePersonalIncomeTax,
  computeVatReturn,
  isVatPeriodEnd,
  peppolMonthlyCharge,
  prepaymentPeriod,
  quarterlySelfEmployedContribution,
  selfEmployedRegularisation,
  vatRegimeAfter,
} from "./belgianTax";
import {
  addDays,
  addMonths,
  isMonthEnd,
  isQuarterEnd,
  monthOf,
  quartersBetween,
  yearMonthOf,
  yearOf,
} from "./calendar";
import { generateOpportunities, issueInvoices, performContractWork } from "./contracts";
import { announceRegularisations, chargeLateInterest, sendFormalNotices, settleDueLiabilities } from "./debts";
import { checkDrivingTime, raiseScheduledEvents, rollRandomEvents } from "./events";
import { assessFinancialHealth, progressReorganisation } from "./insolvency";
import { isAwaitingAnswer } from "./pacing";
import { applyChurn, renewPermits, researchExemption, updateFuelPrice } from "./mechanics";
import { sumCents, toCents } from "./money";
import { decideQuotes } from "./quotes";
import {
  addAccruals,
  addLiability,
  buyOnCredit,
  canPay,
  emptyFiscalYear,
  grossAmount,
  isReceivable,
  postToBank,
  raiseEvent,
  recordExpense,
  refreshCashPosition,
  revenueWhere,
  updateFiscalYear,
  type EngineConfig,
} from "./state";

import { liveCleaningDay } from "./cleaning";
import { closeCleaningMonth } from "./cleaning/audit";
import { endContracts } from "./cleaning/tenders";
import { reviewCareer, trackCareer } from "./career";
import { judgeChallenge } from "./challenges";
import { growCompany } from "./progress";
import { moveRival, publishNews } from "./life";
import { chargePremisesRent, OWNER_DRAW_LABEL, OWNER_PAY_LABEL, payPrivateLife, receiveOwnerIncome } from "./personal";
import { runClientele } from "./clientele";
import { runWorkplace } from "./workplace";
import { runPeople } from "./people";
import { offerProjects, runProjects } from "./projects";
import { livePeople, rollStories } from "./stories";
import { performSubcontractWork, receiveSubcontractorInvoices } from "./subcontracting";
import { rollWeather } from "./weather";

export type { EngineConfig } from "./state";

export type DayStep = (state: GameState, config: EngineConfig) => GameState;

// ---------------------------------------------------------------------------
// API publique
// ---------------------------------------------------------------------------

export const DAY_PIPELINE: readonly DayStep[] = [
  moveToNextDay,
  rollWeather,
  generateOpportunities,
  decideQuotes,
  raiseScheduledEvents,
  rollRandomEvents,
  rollStories,
  checkDrivingTime,
  liveCleaningDay,
  performSubcontractWork,
  performContractWork,
  receiveSubcontractorInvoices,
  runProjects,
  issueInvoices,
  runClientele,
  applyChurn,
  updateFuelPrice,
  collectCustomerPayments,
  markOverdueInvoices,
  runPayroll,
  chargeFixedCosts,
  chargePremisesRent,
  closeCleaningMonth,
  endContracts,
  livePeople,
  runPeople,
  renewPermits,
  updateAssets,
  runWorkplace,
  decideCreditApplication,
  payLoanInstalments,
  chargeOverdraftInterest,
  progressReorganisation,
  // Frais de retard avant la clôture : ils appartiennent à l'année qui se termine.
  chargeLateInterest,
  sendFormalNotices,
  fileTaxReturns,
  announceRegularisations,
  settleDueLiabilities,
  receiveOwnerIncome,
  payPrivateLife,
  refreshCashPosition,
  assessFinancialHealth,
  closeMonth,
  moveRival,
  publishNews,
  offerProjects,
  trackCareer,
  reviewCareer,
  growCompany,
  judgeChallenge,
  refreshCashPosition,
  archiveOldRecords,
];

/** Fait passer exactement un jour. Sans effet si la partie est finie ou attend une décision. */
export function advanceDay(state: GameState, config: EngineConfig): GameState {
  if (isBlocked(state)) return state;
  return DAY_PIPELINE.reduce((current, step) => step(current, config), state);
}

export interface AdvanceResult {
  readonly state: GameState;
  readonly daysElapsed: number;
  /** Événements critiques du dernier jour simulé, cause de la pause. */
  readonly pausedBy: readonly RandomEvent[];
}

/** Avance de `days` jours (7 = semaine suivante) et s'arrête au premier événement critique. */
export function advanceDays(state: GameState, days: number, config: EngineConfig): AdvanceResult {
  let current = state;
  for (let elapsed = 0; elapsed < days; elapsed += 1) {
    if (isBlocked(current)) return { state: current, daysElapsed: elapsed, pausedBy: [] };
    current = advanceDay(current, config);
    const critical = current.events.filter(
      (event) => event.severity === "critical" && event.raisedOn === current.currentDate,
    );
    if (critical.length > 0) return { state: current, daysElapsed: elapsed + 1, pausedBy: critical };
  }
  return { state: current, daysElapsed: days, pausedBy: [] };
}

/** Vrai si la partie est terminée ou si un événement critique attend le choix du joueur. */
export function isBlocked(state: GameState): boolean {
  if (state.company.status === "bankrupt" || state.company.status === "closed") return true;
  return state.events.some((event) => event.severity === "critical" && isAwaitingAnswer(state, event));
}

// ---------------------------------------------------------------------------
// Étapes de la journée
// ---------------------------------------------------------------------------

export function moveToNextDay(state: GameState): GameState {
  return { ...state, currentDate: addDays(state.currentDate, 1), dayNumber: state.dayNumber + 1 };
}

/** Encaisse, TVA comprise, les factures que les clients règlent aujourd'hui. */
export function collectCustomerPayments(state: GameState): GameState {
  const today = state.currentDate;
  const isPaidToday = (invoice: Invoice): boolean =>
    isReceivable(invoice) && invoice.expectedPaymentOn !== null && invoice.expectedPaymentOn <= today;

  const paid = state.invoices.filter(isPaidToday);
  if (paid.length === 0) return state;

  const settled: GameState = {
    ...state,
    invoices: state.invoices.map((invoice) =>
      isPaidToday(invoice) ? { ...invoice, status: "paid", paidOn: today } : invoice,
    ),
  };
  return paid.reduce(
    (current, invoice) =>
      postToBank(current, "customer_payment", grossAmount(invoice), `Facture ${invoice.number}`),
    settled,
  );
}

/** Signale les factures échues ; le joueur décide ensuite des rappels dans Contrats. */
export function markOverdueInvoices(state: GameState): GameState {
  const late = state.invoices.filter((invoice) => invoice.status === "open" && invoice.dueOn < state.currentDate);
  if (late.length === 0) return state;

  const lateIds = new Set(late.map((invoice) => invoice.id));
  const marked: GameState = {
    ...state,
    invoices: state.invoices.map((invoice) =>
      lateIds.has(invoice.id) ? { ...invoice, status: "overdue" } : invoice,
    ),
  };
  return late.reduce(
    (current, invoice) =>
      raiseEvent(current, {
        kind: "customer_payment_late",
        severity: "warning",
        title: "Facture en retard",
        body: `La facture ${invoice.number} est échue et n'est pas payée.`,
        relatedEntityId: invoice.id,
      }),
    marked,
  );
}

/**
 * Le dernier jour du mois : salaires, rémunération du dirigeant, puis indexation pour le mois
 * suivant. Les nets sont payés le jour même ; précompte et ONSS rejoignent la réserve.
 */
export function runPayroll(state: GameState, { law, sector }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;

  const run = computePayrollRun(state.employees, state.currentDate, sector.jointCommittee, law);
  // Le précompte est retenu au travailleur, mais une part reste à l'entreprise si elle fait de la recherche.
  const exemption = researchExemption(state, run, { law, sector });
  const cleared = {
    ...state,
    employees: state.employees.map((employee) => ({ ...employee, weatherDays: [], wageAdvance: 0 })),
  };
  // Un acompte dépassant la paie, par exemple après un départ, est perdu : c'est une charge.
  const advances = sumCents(state.employees.map(({ wageAdvance }) => wageAdvance));
  const withheld = Math.min(advances, run.netWages);
  let next = addLiability(cleared, "wages", "Salaires nets", run.netWages - withheld, state.currentDate);
  next = recordExpense(next, advances - withheld);
  next = addAccruals(next, {
    withholdingTax: run.withholdingTax - exemption,
    socialSecurity: run.socialSecurity,
    holidayContribution: run.annualHolidayContribution,
  });
  next = recordExpense(next, run.employerCost - exemption);
  return indexWages(payOwner(next, law), { law, sector });
}

/** SRL : rémunération avec précompte. Personne physique : prélèvement privé, qui n'est pas une charge. */
function payOwner(state: GameState, law: LawConfig): GameState {
  const { legalForm, ownerMonthlyDraw } = state.company;
  if (ownerMonthlyDraw <= 0) return state;
  if (legalForm === "sole_proprietor") {
    return canPay(state, ownerMonthlyDraw)
      ? postToBank(state, "owner_draw", -ownerMonthlyDraw, OWNER_DRAW_LABEL)
      : state;
  }
  const payslip = computeDirectorPayslip(ownerMonthlyDraw, law);
  const owed = addLiability(state, "wages", OWNER_PAY_LABEL, payslip.net, state.currentDate);
  const accrued = recordExpense(addAccruals(owed, { withholdingTax: payslip.withholdingTax }), payslip.gross);
  return updateFiscalYear(accrued, {
    ownerRemuneration: accrued.finances.fiscalYear.ownerRemuneration + payslip.gross,
  });
}

/** Indexe les salaires en service, les barèmes d'embauche et, en partie, les contrats avec clause de révision. */
function indexWages(state: GameState, { law, sector }: EngineConfig): GameState {
  const effectiveOn = addDays(state.currentDate, 1);
  const rate = scheduledIndexationRate(monthOf(effectiveOn), sector.jointCommittee, law);
  if (rate === 0) return state;

  const isStaff = ({ startsOn, endsOn }: GameState["employees"][number]): boolean =>
    startsOn <= state.currentDate && (endsOn === null || endsOn >= effectiveOn);
  const priceFactor = 1 + rate * sector.market.priceIndexationShare;
  const indexed: GameState = {
    ...state,
    wageIndexFactor: state.wageIndexFactor * (1 + rate),
    employees: state.employees.map((employee) =>
      isStaff(employee) ? indexEmployee(employee, rate, effectiveOn, sector.jointCommittee, law) : employee,
    ),
    contracts: state.contracts.map((contract) =>
      contract.hasIndexation && contract.billing === "monthly_recurring" && contract.status !== "terminated"
        ? { ...contract, netPrice: Math.round(contract.netPrice * priceFactor) }
        : contract,
    ),
  };
  if (!state.employees.some(isStaff)) return indexed;
  return raiseEvent(indexed, {
    kind: "wage_indexation",
    severity: "warning",
    title: "Indexation des salaires",
    body: "Les salaires augmentent dès le mois prochain. Seuls vos contrats récurrents avec clause de révision suivent, en partie.",
    relatedEntityId: null,
    voicemailTriggerId: "accountant_wage_indexation",
  });
}

/** Frais fixes du mois : abonnement Peppol, puis assurances et services du secteur. */
export function chargeFixedCosts(state: GameState, { law, sector }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const dueOn = state.currentDate;
  const peppol = peppolMonthlyCharge(dueOn, state.company.vatRegime, law).net;
  const withPeppol = buyOnCredit(state, { label: "Abonnement Peppol", net: peppol, hasVat: true, dueOn }, law);
  return sector.market.fixedCosts.reduce(
    (current, { label, monthlyNet, hasVat }) =>
      buyOnCredit(current, { label, net: toCents(monthlyNet), hasVat, dueOn }, law),
    withPeppol,
  );
}

/**
 * Le dernier jour du mois, transforme les sommes accumulées en dettes à échéance : cotisations
 * du dirigeant, TVA, précompte, ONSS, puis impôt sur le bénéfice (estimé chaque mois, dû une
 * fois l'année close).
 */
export function fileTaxReturns(state: GameState, { law }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const steps = [
    accrueOwnerContributions,
    fileVatReturn,
    declarePayrollCharges,
    monthOf(state.currentDate) === 12 ? closeFiscalYear : accrueIncomeTax,
  ];
  return steps.reduce((current, step) => step(current, law), state);
}

/** Cotisation provisoire du dirigeant pour le trimestre qui contient `on`. */
export function ownerQuarterlyContribution(state: GameState, on: IsoDate, law: LawConfig): Cents {
  const referenceYear = yearOf(on) - law.selfEmployedContributions.provisionalReferenceYears.value;
  const reference = state.finances.closedFiscalYears.find(({ year }) => year === referenceYear);
  const quarterNumber = quartersBetween(state.company.foundedOn, on) + 1;
  return quarterlySelfEmployedContribution(reference?.ownerIncome ?? null, quarterNumber, law);
}

/** Réserve un tiers de la cotisation chaque mois ; elle est due le dernier jour du trimestre. */
function accrueOwnerContributions(state: GameState, law: LawConfig): GameState {
  const { currentDate, finances } = state;
  const quarterly = ownerQuarterlyContribution(state, currentDate, law);

  const monthOfQuarter = ((monthOf(currentDate) - 1) % 3) + 1;
  const target = Math.round((quarterly * monthOfQuarter) / 3);
  const increase = target - finances.accruals.selfEmployedContributions;
  const accrued = updateFiscalYear(
    recordExpense(addAccruals(state, { selfEmployedContributions: increase }), increase),
    { provisionalContributions: finances.fiscalYear.provisionalContributions + increase },
  );
  if (!isQuarterEnd(currentDate)) return accrued;
  return addLiability(
    addAccruals(accrued, { selfEmployedContributions: -target }),
    "self_employed_contributions",
    "Cotisations sociales du dirigeant",
    target,
    currentDate,
  );
}

function fileVatReturn(state: GameState, law: LawConfig): GameState {
  const { vatRegime } = state.company;
  if (vatRegime === "franchise" || !isVatPeriodEnd(vatRegime, state.currentDate)) return state;

  const { outputVat, deductibleVat } = state.finances.accruals;
  const vatReturn = computeVatReturn(outputVat, deductibleVat, vatRegime, state.currentDate, law);
  const filed = addLiability(
    addAccruals(state, { outputVat: -outputVat, deductibleVat: vatReturn.creditCarriedForward - deductibleVat }),
    "vat",
    "Déclaration TVA",
    vatReturn.amountDue,
    vatReturn.dueOn,
  );
  if (vatReturn.amountDue === 0) return filed;
  return raiseEvent(filed, {
    kind: "vat_deadline",
    severity: "warning",
    title: "Échéance TVA",
    body: "La TVA de la période est déclarée. Gardez ce montant de côté jusqu'à l'échéance.",
    amount: vatReturn.amountDue,
    relatedEntityId: null,
    voicemailTriggerId: "accountant_vat_deadline",
  });
}

/** Précompte chaque mois, ONSS chaque trimestre, vacances ouvriers une fois par an. */
function declarePayrollCharges(state: GameState, law: LawConfig): GameState {
  const { currentDate } = state;
  const { withholdingTax, socialSecurity, holidayContribution } = state.finances.accruals;
  const onss = law.employerContributions;

  let next = addLiability(
    addAccruals(state, { withholdingTax: -withholdingTax }),
    "withholding_tax",
    "Précompte professionnel",
    withholdingTax,
    addMonths(currentDate, 1, law.withholdingTax.monthlyDueDay.value),
  );
  if (isQuarterEnd(currentDate)) {
    next = addLiability(
      addAccruals(next, { socialSecurity: -socialSecurity }),
      "social_security",
      "ONSS du trimestre",
      socialSecurity,
      addMonths(currentDate, 1, onss.dueDayAfterQuarter.value),
    );
  }
  if (monthOf(currentDate) === 12) {
    next = addLiability(
      addAccruals(next, { holidayContribution: -holidayContribution }),
      "social_security",
      "Vacances annuelles des ouvriers",
      holidayContribution,
      `${yearOf(currentDate) + 1}-${onss.blueCollarHolidayAnnualDue.value}`,
    );
  }
  return next;
}

/** Bénéfice de l'année civile en cours, avant impôt sur le bénéfice. */
export function profitToDate(state: GameState): Cents {
  const year = yearOf(state.currentDate);
  return revenueWhere(state, (invoice) => yearOf(invoice.issuedOn) === year) - state.finances.fiscalYear.expenses;
}

interface IncomeTaxAssessment {
  readonly total: Cents;
  readonly balanceDue: Cents;
}

function assessIncomeTax(state: GameState, law: LawConfig, directorRemuneration: Cents): IncomeTaxAssessment {
  const { fiscalYear, taxLossCarryForward } = state.finances;
  const taxableProfit = Math.max(0, profitToDate(state) - taxLossCarryForward);
  if (state.company.legalForm === "srl") {
    return computeCorporateTax(
      {
        taxableProfit,
        directorRemuneration,
        fiscalYearNumber: yearOf(state.currentDate) - yearOf(state.company.foundedOn) + 1,
        prepayments: fiscalYear.prepayments,
      },
      law,
    );
  }
  const total = computePersonalIncomeTax(taxableProfit, law);
  return { total, balanceDue: total - sumCents(fiscalYear.prepayments) };
}

const withMonthIncomeTax = (state: GameState, monthIncomeTax: Cents): GameState => ({
  ...state,
  finances: { ...state.finances, monthIncomeTax },
});

/** Met en réserve l'impôt estimé sur le bénéfice réalisé depuis janvier. */
function accrueIncomeTax(state: GameState, law: LawConfig): GameState {
  const month = monthOf(state.currentDate);
  const annualisedRemuneration = Math.round((state.finances.fiscalYear.ownerRemuneration * 12) / month);
  const estimate = Math.max(0, assessIncomeTax(state, law, annualisedRemuneration).balanceDue);
  const increase = estimate - state.finances.accruals.incomeTax;
  return withMonthIncomeTax(addAccruals(state, { incomeTax: increase }), increase);
}

/** Clôture au 31 décembre : impôt définitif, régularisation des cotisations, pertes reportées. */
function closeFiscalYear(state: GameState, law: LawConfig): GameState {
  const { company, finances, currentDate } = state;
  const { fiscalYear } = finances;
  const year = yearOf(currentDate);
  const isSrl = company.legalForm === "srl";
  const profit = profitToDate(state);
  const incomeTax = assessIncomeTax(state, law, fiscalYear.ownerRemuneration);
  const ownerIncome = Math.max(0, isSrl ? fiscalYear.ownerRemuneration : profit);

  const lastQuarter = quartersBetween(company.foundedOn, currentDate) + 1;
  const quarterNumbers = [3, 2, 1, 0].map((back) => lastQuarter - back).filter((quarter) => quarter >= 1);
  const regularisation = selfEmployedRegularisation(
    ownerIncome,
    fiscalYear.provisionalContributions,
    quarterNumbers,
    law,
  );

  const closed: GameState = {
    ...withMonthIncomeTax(
      addAccruals(state, { incomeTax: -finances.accruals.incomeTax }),
      incomeTax.balanceDue - finances.accruals.incomeTax,
    ),
    company: {
      ...company,
      vatRegime: vatRegimeAfter(
        company.vatRegime,
        revenueWhere(state, (invoice) => yearOf(invoice.issuedOn) === year),
        law,
      ),
    },
  };
  const reset: GameState = {
    ...closed,
    finances: {
      ...closed.finances,
      fiscalYear: emptyFiscalYear(law),
      taxLossCarryForward: Math.max(0, finances.taxLossCarryForward - profit),
      closedFiscalYears: [
        ...finances.closedFiscalYears,
        { year, profitBeforeTax: profit, ownerIncome, incomeTax: incomeTax.total },
      ],
    },
  };
  const taxed = addLiability(
    reset,
    isSrl ? "corporate_tax" : "personal_income_tax",
    `${isSrl ? "Impôt des sociétés" : "Impôt des personnes physiques"} ${year}`,
    incomeTax.balanceDue,
    `${year + 1}-${law.corporateTax.assessmentDue.value}`,
  );
  // Connue dès maintenant mais réclamée plus tard : la réserve l'affiche sans attendre.
  return addLiability(
    recordExpense(taxed, regularisation),
    "self_employed_contributions",
    `Régularisation des cotisations ${year}`,
    regularisation,
    addMonths(currentDate, law.selfEmployedContributions.regularisationDelayYears.value * 12, 31),
  );
}

/** Action du joueur : versement anticipé d'impôt. Sans effet si trop tard dans l'année ou sans argent. */
export function payTaxPrepayment(state: GameState, amount: Cents, law: LawConfig): GameState {
  const period = prepaymentPeriod(state.currentDate, law);
  if (period === null || amount <= 0 || !canPay(state, amount)) return state;
  const { fiscalYear, accruals } = state.finances;
  const paid = updateFiscalYear(state, {
    prepayments: fiscalYear.prepayments.map((existing, index) => (index === period ? existing + amount : existing)),
  });
  const category = state.company.legalForm === "srl" ? "corporate_tax" : "personal_income_tax";
  return refreshCashPosition(
    postToBank(
      addAccruals(paid, { incomeTax: -Math.min(amount, accruals.incomeTax) }),
      category,
      -amount,
      "Versement anticipé",
    ),
  );
}

/** Le dernier jour du mois, fige les indicateurs utilisés par les graphiques. */
export function closeMonth(state: GameState): GameState {
  if (!isMonthEnd(state.currentDate)) return state;

  const month = yearMonthOf(state.currentDate);
  const movements = state.ledger.filter((entry) => yearMonthOf(entry.date) === month).map((entry) => entry.amount);
  const collected = state.ledger.filter(({ date, category }) => category === "customer_payment" && yearMonthOf(date) === month);
  const receivables = state.invoices.filter(isReceivable);

  const invoicedRevenue = revenueWhere(state, (invoice) => yearMonthOf(invoice.issuedOn) === month);

  const metrics: MonthlyMetrics = {
    month,
    invoicedRevenue,
    cashIn: sumCents(movements.filter((amount) => amount > 0)),
    collectedRevenue: sumCents(collected.map(({ amount }) => amount)),
    cashOut: -sumCents(movements.filter((amount) => amount < 0)),
    closingBankBalance: state.finances.bankBalance,
    closingTaxReserve: state.finances.taxReserve,
    closingAvailableCash: state.finances.availableCash,
    receivables: sumCents(receivables.map(grossAmount)),
    overdueReceivables: sumCents(receivables.filter((invoice) => invoice.status === "overdue").map(grossAmount)),
    headcount: state.employees.filter(
      (employee) =>
        employee.startsOn <= state.currentDate && (employee.endsOn === null || employee.endsOn >= state.currentDate),
    ).length,
    operatingResult: invoicedRevenue - state.finances.monthExpenses,
    netResult: invoicedRevenue - state.finances.monthExpenses - state.finances.monthIncomeTax,
  };
  return {
    ...state,
    finances: { ...state.finances, monthExpenses: 0, monthIncomeTax: 0 },
    monthlyMetrics: [...state.monthlyMetrics, metrics],
  };
}

const RECORD_RETENTION_DAYS = 120;
/** Le chiffre d'affaires des douze derniers mois reste consultable. */
const INVOICE_RETENTION_DAYS = 400;

/** Le dernier jour du mois, retire les anciennes écritures closes : la sauvegarde garde une taille stable. */
export function archiveOldRecords(state: GameState): GameState {
  const { currentDate } = state;
  if (!isMonthEnd(currentDate)) return state;
  const cutoff = addDays(currentDate, -RECORD_RETENTION_DAYS);
  const invoiceCutoff = addDays(currentDate, -INVOICE_RETENTION_DAYS);

  const invoices = state.invoices.filter((invoice) => isReceivable(invoice) || invoice.issuedOn >= invoiceCutoff);
  const contracts = state.contracts.filter(
    ({ status, endsOn }) => status === "planned" || status === "active" || (endsOn ?? currentDate) >= cutoff,
  );
  const quotes = state.quotes.filter(
    ({ status, createdOn }) => status === "draft" || status === "sent" || status === "negotiating" || createdOn >= cutoff,
  );
  const contractIds = new Set(contracts.map(({ id }) => id));
  const activeCustomerIds = new Set([...invoices, ...contracts, ...quotes].map(({ customerId }) => customerId));
  return {
    ...state,
    invoices,
    contracts,
    operations: {
      ...state.operations,
      subcontracts: state.operations.subcontracts.filter(
        ({ status, contractId }) => status !== "settled" || contractIds.has(contractId),
      ),
    },
    quotes,
    customers: state.customers.filter(({ id }) => activeCustomerIds.has(id)),
    ledger: state.ledger.filter(({ date }) => date >= cutoff),
    liabilities: state.liabilities.filter(({ status, dueOn }) => status !== "paid" || dueOn >= cutoff),
    events: state.events.filter(
      (event) => event.raisedOn >= invoiceCutoff || (event.severity === "critical" && isAwaitingAnswer(state, event)),
    ),
  };
}
