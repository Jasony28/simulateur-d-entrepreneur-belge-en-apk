/** Opérations de base sur l'état : banque, dettes, charges, réserve, événements. Fonctions pures. */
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
  RandomEvent,
  SectorConfig,
} from "../types/game";
import { vatOn } from "./belgianTax";
import { yearOf } from "./calendar";
import { sumCents } from "./money";

/** Données fixes, injectées : le moteur n'importe ni loi ni secteur. */
export interface EngineConfig {
  readonly law: LawConfig;
  readonly sector: SectorConfig;
}

export interface ReserveBreakdown {
  readonly vat: Cents;
  readonly withholdingTax: Cents;
  readonly socialSecurity: Cents;
  readonly selfEmployedContributions: Cents;
  readonly incomeTax: Cents;
}

/** Détail de la réserve « TVA, précompte & cotisations dus » : sommes accumulées et déjà déclarées. */
export function reserveBreakdown(state: GameState): ReserveBreakdown {
  const { accruals } = state.finances;
  const declared = (...kinds: readonly LiabilityKind[]): Cents =>
    sumCents(
      state.liabilities
        .filter((liability) => liability.status !== "paid" && kinds.includes(liability.kind))
        // Un remboursement attendu n'est pas encore de l'argent disponible.
        .map((liability) => Math.max(0, liability.amount)),
    );
  return {
    // Un crédit de TVA n'est pas de l'argent disponible : il ne réduit pas la réserve.
    vat: Math.max(0, accruals.outputVat - accruals.deductibleVat) + declared("vat"),
    withholdingTax: accruals.withholdingTax + declared("withholding_tax"),
    socialSecurity: accruals.socialSecurity + accruals.holidayContribution + declared("social_security"),
    selfEmployedContributions: accruals.selfEmployedContributions + declared("self_employed_contributions"),
    incomeTax: accruals.incomeTax + declared("corporate_tax", "personal_income_tax"),
  };
}

/** Recalcule la réserve fiscale et sociale, puis la trésorerie réellement disponible. */
export function refreshCashPosition(state: GameState): GameState {
  const taxReserve = sumCents(Object.values(reserveBreakdown(state)));
  const availableCash = state.finances.bankBalance - taxReserve;
  return { ...state, finances: { ...state.finances, taxReserve, availableCash } };
}


/** Seul point d'écriture du solde bancaire : le journal et le solde restent toujours d'accord. */
export function postToBank(state: GameState, category: LedgerCategory, amount: Cents, label: string): GameState {
  return {
    ...state,
    finances: { ...state.finances, bankBalance: state.finances.bankBalance + amount },
    ledger: [...state.ledger, { date: state.currentDate, category, amount, label }],
  };
}

type NewEvent = Pick<RandomEvent, "kind" | "severity" | "title" | "body" | "relatedEntityId"> &
  Partial<Pick<RandomEvent, "templateId" | "amount" | "choices" | "voicemailTriggerId">>;

export function raiseEvent(state: GameState, event: NewEvent): GameState {
  const raised: RandomEvent = {
    templateId: null,
    amount: null,
    choices: [],
    voicemailTriggerId: null,
    ...event,
    id: `event-${state.nextId}`,
    raisedOn: state.currentDate,
    chosenOptionId: null,
  };
  return { ...state, nextId: state.nextId + 1, events: [...state.events, raised] };
}

export const canPay = (state: GameState, amount: Cents): boolean =>
  state.finances.bankBalance - amount >= -state.finances.overdraftLimit;

/** Achats du joueur aujourd'hui : décidés, mais débités en fin de journée. */
export const spentToday = ({ liabilities, currentDate }: GameState): Cents =>
  sumCents(liabilities.filter(({ kind, status, dueOn }) => kind === "supplier" && status !== "paid" && dueOn === currentDate).map(({ amount }) => amount));

/** Pour un achat décidé par le joueur : le même euro ne sert pas deux fois le même jour. */
export const canAfford = (state: GameState, amount: Cents): boolean => canPay(state, amount + spentToday(state));

export const isReceivable = (invoice: Invoice): boolean => invoice.status === "open" || invoice.status === "overdue";

/** À recevoir, TVA comprise, avec les intérêts réclamés et les remises. */
export const grossAmount = (invoice: Invoice): Cents => invoice.netAmount + invoice.vatAmount + invoice.adjustment;

export const revenueWhere = (state: GameState, matches: (invoice: Invoice) => boolean): Cents =>
  sumCents(state.invoices.filter(matches).map((invoice) => invoice.netAmount));

export const emptyFiscalYear = (law: LawConfig): FiscalYearToDate => ({
  expenses: 0,
  ownerRemuneration: 0,
  provisionalContributions: 0,
  prepayments: law.corporateTax.prepaymentCredits.value.map(() => 0),
});

export const updateFiscalYear = (state: GameState, changes: Partial<FiscalYearToDate>): GameState => ({
  ...state,
  finances: { ...state.finances, fiscalYear: { ...state.finances.fiscalYear, ...changes } },
});

/** Charge déductible hors TVA récupérable. N'affecte pas la banque : le paiement est un autre mouvement. */
export const recordExpense = (state: GameState, amount: Cents): GameState =>
  updateFiscalYear(
    { ...state, finances: { ...state.finances, monthExpenses: state.finances.monthExpenses + amount } },
    { expenses: state.finances.fiscalYear.expenses + amount },
  );

export function addAccruals(state: GameState, increases: Partial<Accruals>): GameState {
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
    noticeSentOn: null,
    lateCharges: 0,
    interestUntil: null,
    planId: null,
    isFrozen: false,
  };
  return { ...state, nextId: state.nextId + 1, liabilities: [...state.liabilities, liability] };
}

export const replaceLoan = (state: GameState, loan: Loan): GameState => ({
  ...state,
  loans: state.loans.map((existing) => (existing.id === loan.id ? loan : existing)),
});

export const replaceLiability = (state: GameState, liability: Liability): GameState => ({
  ...state,
  liabilities: state.liabilities.map((existing) => (existing.id === liability.id ? liability : existing)),
});

export interface Purchase {
  readonly label: string;
  readonly net: Cents;
  readonly hasVat: boolean;
  readonly dueOn: IsoDate;
}

/** Achat à un fournisseur : dette TVA comprise, TVA récupérable et charge du mois. */
export function buyOnCredit(state: GameState, purchase: Purchase, law: LawConfig): GameState {
  const vat = purchase.hasVat ? vatOn(purchase.net, "standard_21", law) : 0;
  const deductibleVat = state.company.vatRegime === "franchise" ? 0 : vat;
  const owed = addLiability(state, "supplier", purchase.label, purchase.net + vat, purchase.dueOn);
  return recordExpense(addAccruals(owed, { deductibleVat }), purchase.net + vat - deductibleVat);
}

export function changeReputation(state: GameState, delta: number): GameState {
  const reputation = Math.min(100, Math.max(0, state.company.reputation + delta));
  return { ...state, company: { ...state.company, reputation } };
}

/** Chiffre d'affaires HTVA facturé depuis le 1er janvier. */
export const invoicedThisYear = (state: GameState): Cents =>
  revenueWhere(state, ({ issuedOn }) => yearOf(issuedOn) === yearOf(state.currentDate));

/** Action du joueur : rémunération mensuelle (SRL) ou prélèvement privé. */
export const setOwnerDraw = (state: GameState, amount: Cents): GameState =>
  refreshCashPosition({ ...state, company: { ...state.company, ownerMonthlyDraw: Math.max(0, Math.round(amount)) } });
