/**
 * Moteur journalier : fonctions pures, sans React, sans horloge système, sans Math.random().
 *
 * Une journée est une suite d'étapes `(state, config) => state` exécutées dans l'ordre de
 * DAY_PIPELINE. L'ordre compte : on encaisse les clients avant de payer les dettes, et la
 * réserve fiscale est recalculée après tous les mouvements.
 *
 * Étapes marquées [SQUELETTE] : elles rendent l'état inchangé et décrivent ce qui sera codé.
 */
import type {
  Accruals,
  Cents,
  FiscalYearToDate,
  GameState,
  Invoice,
  IsoDate,
  LawConfig,
  LedgerCategory,
  Liability,
  LiabilityKind,
  Loan,
  MonthlyMetrics,
  RandomEvent,
  SectorConfig,
} from "../types/game";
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
import { sumCents } from "./money";

/** Données fixes, injectées : le moteur n'importe ni loi ni secteur. */
export interface EngineConfig {
  readonly law: LawConfig;
  readonly sector: SectorConfig;
}

export type DayStep = (state: GameState, config: EngineConfig) => GameState;

// ---------------------------------------------------------------------------
// API publique
// ---------------------------------------------------------------------------

export const DAY_PIPELINE: readonly DayStep[] = [
  moveToNextDay,
  rollWeather,
  performContractWork,
  issueInvoices,
  collectCustomerPayments,
  markOverdueInvoices,
  runPayroll,
  chargeFixedCosts,
  payLoanInstalments,
  fileTaxReturns,
  settleDueLiabilities,
  updateAssets,
  rollRandomEvents,
  refreshCashPosition,
  assessFinancialHealth,
  closeMonth,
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

/** Vrai si la partie est terminée ou si un événement attend le choix du joueur. */
export function isBlocked(state: GameState): boolean {
  if (state.company.status === "bankrupt" || state.company.status === "closed") return true;
  return state.events.some((event) => event.choices.length > 0 && event.chosenOptionId === null);
}

// ---------------------------------------------------------------------------
// Étapes de la journée
// ---------------------------------------------------------------------------

export function moveToNextDay(state: GameState): GameState {
  return { ...state, currentDate: addDays(state.currentDate, 1), dayNumber: state.dayNumber + 1 };
}

/** [SQUELETTE, étape 4] Tire la météo selon le mois ; sert aux secteurs extérieurs. */
export function rollWeather(state: GameState, _config: EngineConfig): GameState {
  return state;
}

/**
 * [SQUELETTE, étape 3] Avance les prestations les jours ouvrables : heures disponibles
 * (hors absences et chômage intempéries), matériel requis, saisonnalité, qualité.
 */
export function performContractWork(state: GameState, _config: EngineConfig): GameState {
  return state;
}

/**
 * [SQUELETTE, étape 3] Émet les factures des contrats dont `nextInvoiceOn` est atteint :
 * traitement TVA, ajout à `accruals.outputVat`, échéance, et tirage de `expectedPaymentOn`
 * selon la fiabilité du client.
 */
export function issueInvoices(state: GameState, _config: EngineConfig): GameState {
  return state;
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

/** Signale les factures échues. Étape 5 : rappels, intérêts de retard, indemnité, mise en demeure. */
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
  let next = addLiability(state, "wages", "Salaires nets", run.netWages, state.currentDate);
  next = addAccruals(next, {
    withholdingTax: run.withholdingTax,
    socialSecurity: run.socialSecurity,
    holidayContribution: run.annualHolidayContribution,
  });
  next = recordExpense(next, run.employerCost);
  return indexWages(payOwner(next, law), { law, sector });
}

/** SRL : rémunération avec précompte. Personne physique : prélèvement privé, qui n'est pas une charge. */
function payOwner(state: GameState, law: LawConfig): GameState {
  const { legalForm, ownerMonthlyDraw } = state.company;
  if (ownerMonthlyDraw <= 0) return state;
  if (legalForm === "sole_proprietor") {
    return canPay(state, ownerMonthlyDraw)
      ? postToBank(state, "owner_draw", -ownerMonthlyDraw, "Prélèvement privé")
      : state;
  }
  const payslip = computeDirectorPayslip(ownerMonthlyDraw, law);
  const owed = addLiability(state, "wages", "Rémunération nette du dirigeant", payslip.net, state.currentDate);
  const accrued = recordExpense(addAccruals(owed, { withholdingTax: payslip.withholdingTax }), payslip.gross);
  return updateFiscalYear(accrued, {
    ownerRemuneration: accrued.finances.fiscalYear.ownerRemuneration + payslip.gross,
  });
}

function indexWages(state: GameState, { law, sector }: EngineConfig): GameState {
  const effectiveOn = addDays(state.currentDate, 1);
  const rate = scheduledIndexationRate(monthOf(effectiveOn), sector.jointCommittee, law);
  const isStaff = ({ startsOn, endsOn }: GameState["employees"][number]): boolean =>
    startsOn <= state.currentDate && (endsOn === null || endsOn >= effectiveOn);
  if (rate === 0 || !state.employees.some(isStaff)) return state;

  const indexed: GameState = {
    ...state,
    employees: state.employees.map((employee) =>
      isStaff(employee) ? indexEmployee(employee, rate, effectiveOn, sector.jointCommittee, law) : employee,
    ),
  };
  return raiseEvent(indexed, {
    kind: "wage_indexation",
    severity: "warning",
    title: "Indexation des salaires",
    body: "Les salaires augmentent dès le mois prochain.",
    relatedEntityId: null,
    voicemailTriggerId: "accountant_wage_indexation",
  });
}

/** Frais fixes légaux du mois : abonnement Peppol. Assurances et loyers viendront à l'étape 3. */
export function chargeFixedCosts(state: GameState, { law }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const { net, vat, deductibleVat } = peppolMonthlyCharge(state.currentDate, state.company.vatRegime, law);
  const owed = addLiability(state, "supplier", "Abonnement Peppol", net + vat, state.currentDate);
  return recordExpense(addAccruals(owed, { deductibleVat }), net + vat - deductibleVat);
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

/** Réserve un tiers de la cotisation chaque mois ; elle est due le dernier jour du trimestre. */
function accrueOwnerContributions(state: GameState, law: LawConfig): GameState {
  const { currentDate, company, finances } = state;
  const referenceYear = yearOf(currentDate) - law.selfEmployedContributions.provisionalReferenceYears.value;
  const referenceIncome = finances.closedFiscalYears.find(({ year }) => year === referenceYear)?.ownerIncome ?? null;
  const quarterNumber = quartersBetween(company.foundedOn, currentDate) + 1;
  const quarterly = quarterlySelfEmployedContribution(referenceIncome, quarterNumber, law);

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
    body: `La TVA de la période est à payer pour le ${vatReturn.dueOn}.`,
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

/** Met en réserve l'impôt estimé sur le bénéfice réalisé depuis janvier. */
function accrueIncomeTax(state: GameState, law: LawConfig): GameState {
  const month = monthOf(state.currentDate);
  const annualisedRemuneration = Math.round((state.finances.fiscalYear.ownerRemuneration * 12) / month);
  const estimate = Math.max(0, assessIncomeTax(state, law, annualisedRemuneration).balanceDue);
  return addAccruals(state, { incomeTax: estimate - state.finances.accruals.incomeTax });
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
    ...addAccruals(state, { incomeTax: -finances.accruals.incomeTax }),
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

/** Prélève les mensualités. Un impayé est représenté chaque jour jusqu'au paiement. */
export function payLoanInstalments(state: GameState): GameState {
  return state.loans.reduce((current, loan) => {
    if (loan.outstanding <= 0 || loan.nextDueOn > current.currentDate) return current;

    const interest = Math.round((loan.outstanding * loan.annualRate) / 12);
    const payment = Math.min(loan.monthlyPayment, loan.outstanding + interest);

    if (!canPay(current, payment)) {
      if (loan.arrearsSince !== null) return current;
      return raiseEvent(replaceLoan(current, { ...loan, arrearsSince: current.currentDate }), {
        kind: "loan_payment_missed",
        severity: "critical",
        title: "Mensualité refusée",
        body: `${loan.lender} n'a pas pu prélever la mensualité du crédit.`,
        relatedEntityId: loan.id,
        voicemailTriggerId: "banker_overdraft_limit",
      });
    }

    const updated: Loan = {
      ...loan,
      outstanding: loan.outstanding + interest - payment,
      nextDueOn: addMonths(loan.nextDueOn, 1, loan.dueDay),
      arrearsSince: null,
    };
    const paid = postToBank(replaceLoan(current, updated), "loan", -payment, `Mensualité ${loan.lender}`);
    return recordExpense(paid, interest);
  }, state);
}

/**
 * Paie les dettes échues, la plus ancienne d'abord, dans la limite du découvert autorisé.
 * Étape 5 : pendant une PRJ, les dettes antérieures à l'ouverture seront gelées ici.
 */
export function settleDueLiabilities(state: GameState): GameState {
  const due = state.liabilities
    .filter((liability) => liability.status !== "paid" && liability.dueOn <= state.currentDate)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));

  return due.reduce((current, liability) => {
    if (canPay(current, liability.amount)) {
      const paid: Liability = { ...liability, status: "paid", paidOn: current.currentDate };
      return postToBank(replaceLiability(current, paid), liability.kind, -liability.amount, liability.label);
    }
    if (liability.status === "overdue") return current;
    return raiseEvent(replaceLiability(current, { ...liability, status: "overdue" }), {
      kind: "liability_missed",
      severity: "critical",
      title: "Paiement impossible",
      body: `Trésorerie insuffisante pour : ${liability.label}.`,
      relatedEntityId: liability.id,
      voicemailTriggerId: "accountant_unpaid_debt",
    });
  }, state);
}

/** [SQUELETTE, étape 3] Chaque mois : amortissements, loyers de leasing, entretien, usure. */
export function updateAssets(state: GameState, _config: EngineConfig): GameState {
  return state;
}

/** [SQUELETTE, étape 5] Tire les événements de `sector.events` avec nextRandom et leur délai de reprise. */
export function rollRandomEvents(state: GameState, _config: EngineConfig): GameState {
  return state;
}

/** Recalcule la réserve fiscale et sociale, puis la trésorerie réellement disponible. */
export function refreshCashPosition(state: GameState): GameState {
  const { accruals, bankBalance } = state.finances;
  const declared = sumCents(
    state.liabilities
      .filter((liability) => liability.status !== "paid" && RESERVED_KINDS.has(liability.kind))
      // Un remboursement attendu n'est pas encore de l'argent disponible.
      .map((liability) => Math.max(0, liability.amount)),
  );
  const accrued =
    // Un crédit de TVA n'est pas de l'argent disponible : il ne réduit pas la réserve.
    Math.max(0, accruals.outputVat - accruals.deductibleVat) +
    accruals.withholdingTax +
    accruals.socialSecurity +
    accruals.holidayContribution +
    accruals.selfEmployedContributions +
    accruals.incomeTax;
  const taxReserve = declared + accrued;
  return { ...state, finances: { ...state.finances, taxReserve, availableCash: bankBalance - taxReserve } };
}

/**
 * Suit le découvert et le défaut de paiement. Le risque de faillite est signalé une fois par
 * épisode ; l'étape 5 ajoutera le choix PRJ, renflouement ou aveu de faillite.
 */
export function assessFinancialHealth(state: GameState, config: EngineConfig): GameState {
  const { bankBalance, overdraftSince, daysInPaymentDefault } = state.finances;
  const isOverdrawn = bankBalance < 0;
  const isInDefault =
    state.liabilities.some((liability) => liability.status === "overdue") ||
    state.loans.some((loan) => loan.arrearsSince !== null);
  const defaultDays = isInDefault ? daysInPaymentDefault + 1 : 0;

  let next: GameState = {
    ...state,
    finances: {
      ...state.finances,
      overdraftSince: isOverdrawn ? (overdraftSince ?? state.currentDate) : null,
      daysInPaymentDefault: defaultDays,
    },
  };

  if (isOverdrawn && overdraftSince === null) {
    next = raiseEvent(next, {
      kind: "overdraft_started",
      severity: "critical",
      title: "Compte à découvert",
      body: "Le solde bancaire est passé sous zéro, dans la limite autorisée par la banque.",
      relatedEntityId: null,
    });
  }
  if (defaultDays === config.law.insolvency.paymentDefaultDaysBeforeBankruptcy.value) {
    next = raiseEvent(next, {
      kind: "bankruptcy_risk",
      severity: "critical",
      title: "Cessation de paiements",
      body: "Des dettes échues restent impayées depuis trop longtemps. La faillite menace.",
      relatedEntityId: null,
      voicemailTriggerId: "accountant_bankruptcy_risk",
    });
  }
  return next;
}

/** Le dernier jour du mois, fige les indicateurs utilisés par les graphiques. */
export function closeMonth(state: GameState): GameState {
  if (!isMonthEnd(state.currentDate)) return state;

  const month = yearMonthOf(state.currentDate);
  const movements = state.ledger.filter((entry) => yearMonthOf(entry.date) === month).map((entry) => entry.amount);
  const receivables = state.invoices.filter(isReceivable);

  const invoicedRevenue = revenueWhere(state, (invoice) => yearMonthOf(invoice.issuedOn) === month);

  const metrics: MonthlyMetrics = {
    month,
    invoicedRevenue,
    cashIn: sumCents(movements.filter((amount) => amount > 0)),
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
  };
  return {
    ...state,
    finances: { ...state.finances, monthExpenses: 0 },
    monthlyMetrics: [...state.monthlyMetrics, metrics],
  };
}

// ---------------------------------------------------------------------------
// Briques partagées
// ---------------------------------------------------------------------------

/** Dettes couvertes par la réserve « TVA, précompte & cotisations dus » du HUD. */
const RESERVED_KINDS: ReadonlySet<LiabilityKind> = new Set<LiabilityKind>([
  "vat",
  "withholding_tax",
  "social_security",
  "self_employed_contributions",
  "corporate_tax",
  "personal_income_tax",
]);

/** Seul point d'écriture du solde bancaire : le journal et le solde restent toujours d'accord. */
export function postToBank(state: GameState, category: LedgerCategory, amount: Cents, label: string): GameState {
  return {
    ...state,
    finances: { ...state.finances, bankBalance: state.finances.bankBalance + amount },
    ledger: [...state.ledger, { date: state.currentDate, category, amount, label }],
  };
}

type NewEvent = Pick<RandomEvent, "kind" | "severity" | "title" | "body" | "relatedEntityId"> &
  Partial<Pick<RandomEvent, "templateId" | "choices" | "voicemailTriggerId">>;

export function raiseEvent(state: GameState, event: NewEvent): GameState {
  const raised: RandomEvent = {
    templateId: null,
    choices: [],
    voicemailTriggerId: null,
    ...event,
    id: `event-${state.nextId}`,
    raisedOn: state.currentDate,
    chosenOptionId: null,
  };
  return { ...state, nextId: state.nextId + 1, events: [...state.events, raised] };
}

const canPay = (state: GameState, amount: Cents): boolean =>
  state.finances.bankBalance - amount >= -state.finances.overdraftLimit;

const isReceivable = (invoice: Invoice): boolean => invoice.status === "open" || invoice.status === "overdue";

const grossAmount = (invoice: Invoice): Cents => invoice.netAmount + invoice.vatAmount;

const revenueWhere = (state: GameState, matches: (invoice: Invoice) => boolean): Cents =>
  sumCents(state.invoices.filter(matches).map((invoice) => invoice.netAmount));

export const emptyFiscalYear = (law: LawConfig): FiscalYearToDate => ({
  expenses: 0,
  ownerRemuneration: 0,
  provisionalContributions: 0,
  prepayments: law.corporateTax.prepaymentCredits.value.map(() => 0),
});

const updateFiscalYear = (state: GameState, changes: Partial<FiscalYearToDate>): GameState => ({
  ...state,
  finances: { ...state.finances, fiscalYear: { ...state.finances.fiscalYear, ...changes } },
});

/** Charge déductible hors TVA récupérable. N'affecte pas la banque : le paiement est un autre mouvement. */
export const recordExpense = (state: GameState, amount: Cents): GameState =>
  updateFiscalYear(
    { ...state, finances: { ...state.finances, monthExpenses: state.finances.monthExpenses + amount } },
    { expenses: state.finances.fiscalYear.expenses + amount },
  );

function addAccruals(state: GameState, increases: Partial<Accruals>): GameState {
  const { accruals } = state.finances;
  const add = (key: keyof Accruals): Cents => accruals[key] + (increases[key] ?? 0);
  return {
    ...state,
    finances: {
      ...state.finances,
      accruals: {
        outputVat: add("outputVat"),
        deductibleVat: add("deductibleVat"),
        withholdingTax: add("withholdingTax"),
        socialSecurity: add("socialSecurity"),
        holidayContribution: add("holidayContribution"),
        selfEmployedContributions: add("selfEmployedContributions"),
        incomeTax: add("incomeTax"),
      },
    },
  };
}

/** Crée une dette à échéance. Un montant négatif est un remboursement à recevoir. */
export function addLiability(
  state: GameState,
  kind: LiabilityKind,
  label: string,
  amount: Cents,
  dueOn: IsoDate,
): GameState {
  if (amount === 0) return state;
  const liability: Liability = {
    id: `liability-${state.nextId}`,
    kind,
    label,
    amount,
    createdOn: state.currentDate,
    dueOn,
    status: "open",
    paidOn: null,
  };
  return { ...state, nextId: state.nextId + 1, liabilities: [...state.liabilities, liability] };
}

const replaceLoan = (state: GameState, loan: Loan): GameState => ({
  ...state,
  loans: state.loans.map((existing) => (existing.id === loan.id ? loan : existing)),
});

const replaceLiability = (state: GameState, liability: Liability): GameState => ({
  ...state,
  liabilities: state.liabilities.map((existing) => (existing.id === liability.id ? liability : existing)),
});
