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
  Cents,
  GameState,
  Invoice,
  LawConfig,
  LedgerCategory,
  Liability,
  LiabilityKind,
  Loan,
  MonthlyMetrics,
  RandomEvent,
  SectorConfig,
} from "../types/game";
import { addDays, addMonths, isMonthEnd, yearMonthOf } from "./calendar";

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
  fileTaxReturns,
  payLoanInstalments,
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
 * [SQUELETTE, étape 2 : belgianPayroll.ts] En fin de mois, crée une dette « wages » pour le net
 * et alimente `accruals` (précompte, ONSS). Gère pécules, prime de fin d'année, salaire garanti,
 * indexation et réductions premiers engagements.
 */
export function runPayroll(state: GameState, _config: EngineConfig): GameState {
  return state;
}

/**
 * [SQUELETTE, étape 2 : belgianTax.ts] En fin de période, transforme `accruals` en dettes à
 * échéance : TVA, précompte, ONSS, cotisations du dirigeant, ISoc ou IPP, versements anticipés.
 */
export function fileTaxReturns(state: GameState, _config: EngineConfig): GameState {
  return state;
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
        voicemailTriggerId: "banker_loan_missed",
      });
    }

    const updated: Loan = {
      ...loan,
      outstanding: loan.outstanding + interest - payment,
      nextDueOn: addMonths(loan.nextDueOn, 1, loan.dueDay),
      arrearsSince: null,
    };
    return postToBank(replaceLoan(current, updated), "loan", -payment, `Mensualité ${loan.lender}`);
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
      voicemailTriggerId: "accountant_liability_missed",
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
  const declared = sum(
    state.liabilities
      .filter((liability) => liability.status !== "paid" && RESERVED_KINDS.has(liability.kind))
      .map((liability) => liability.amount),
  );
  const accrued =
    // Un crédit de TVA n'est pas de l'argent disponible : il ne réduit pas la réserve.
    Math.max(0, accruals.outputVat - accruals.deductibleVat) +
    accruals.withholdingTax +
    accruals.socialSecurity +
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
      body: "Le solde bancaire est passé sous zéro.",
      relatedEntityId: null,
      voicemailTriggerId: "banker_overdraft",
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

  const metrics: MonthlyMetrics = {
    month,
    invoicedRevenue: sum(
      state.invoices.filter((invoice) => yearMonthOf(invoice.issuedOn) === month).map((invoice) => invoice.netAmount),
    ),
    cashIn: sum(movements.filter((amount) => amount > 0)),
    cashOut: -sum(movements.filter((amount) => amount < 0)),
    closingBankBalance: state.finances.bankBalance,
    closingTaxReserve: state.finances.taxReserve,
    closingAvailableCash: state.finances.availableCash,
    receivables: sum(receivables.map(grossAmount)),
    overdueReceivables: sum(receivables.filter((invoice) => invoice.status === "overdue").map(grossAmount)),
    headcount: state.employees.filter(
      (employee) =>
        employee.startsOn <= state.currentDate && (employee.endsOn === null || employee.endsOn >= state.currentDate),
    ).length,
    operatingResult: null,
  };
  return { ...state, monthlyMetrics: [...state.monthlyMetrics, metrics] };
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

const sum = (amounts: readonly Cents[]): Cents => amounts.reduce((total, amount) => total + amount, 0);

const replaceLoan = (state: GameState, loan: Loan): GameState => ({
  ...state,
  loans: state.loans.map((existing) => (existing.id === loan.id ? loan : existing)),
});

const replaceLiability = (state: GameState, liability: Liability): GameState => ({
  ...state,
  liabilities: state.liabilities.map((existing) => (existing.id === liability.id ? liability : existing)),
});
