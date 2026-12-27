/**
 * Patrimoine privé du dirigeant. Il n'est crédité que par ce que la banque de l'entreprise lui a
 * réellement versé : rémunération nette, dividendes nets et loyer de son propre dépôt.
 */
import { lifestyle } from "../data/life";
import type { Cents, GameState, LifestyleItem, PersonalWealth } from "../types/game";
import { addDays, addMonths, daysBetween, isMonthEnd, yearOf } from "./calendar";
import { changeEnergy, restOwner, updateLife } from "./life";
import { balanceSheet } from "./mechanics";
import { applyRate, sumCents, toCents } from "./money";
import { loanSchedule } from "./banking";
import { addLiability, buyOnCredit, postToBank, refreshCashPosition, type EngineConfig } from "./state";

export const OWNER_DRAW_LABEL = "Prélèvement privé";
export const OWNER_PAY_LABEL = "Rémunération nette du dirigeant";
export const RENT_LABEL = "Loyer du dépôt au dirigeant";
const PRIVATE_INCOME_LABELS: readonly string[] = [OWNER_DRAW_LABEL, OWNER_PAY_LABEL, RENT_LABEL];

const MOVEMENT_LIMIT = 40;
const BROKE_ENERGY = -6;

const updatePersonal = (state: GameState, changes: Partial<PersonalWealth>): GameState =>
  updateLife(state, { personal: { ...state.life.personal, ...changes } });

function moveSavings(state: GameState, amount: Cents, label: string): GameState {
  if (amount === 0) return state;
  const { savings, movements } = state.life.personal;
  return updatePersonal(state, {
    savings: savings + amount,
    movements: [...movements, { date: state.currentDate, amount, label }].slice(-MOVEMENT_LIMIT),
  });
}

/** Chaque jour, reprend dans l'épargne ce que l'entreprise a payé aujourd'hui au dirigeant. */
export const receiveOwnerIncome = (state: GameState): GameState =>
  state.ledger
    .filter(({ date, amount, label }) => date === state.currentDate && amount < 0 && PRIVATE_INCOME_LABELS.includes(label))
    .reduce((current, { amount, label }) => moveSavings(current, -amount, label), state);

const ownedItems = ({ life }: GameState): readonly LifestyleItem[] =>
  lifestyle.items.filter(({ id }) => life.personal.ownedItemIds.includes(id));

/** Avant le règlement des dettes du dernier jour du mois : la société doit le loyer de votre dépôt. Un loyer n'a pas de TVA. */
export const chargePremisesRent = (state: GameState, { law }: EngineConfig): GameState =>
  isMonthEnd(state.currentDate)
    ? ownedItems(state).reduce(
        (current, { monthlyRent }) =>
          buyOnCredit(current, { label: RENT_LABEL, net: toCents(monthlyRent), hasVat: false, dueOn: state.currentDate }, law),
        state,
      )
    : state;

/** Le dernier jour du mois : vie courante et crédit privé. Le liquide non déclaré paie en premier. */
export function payPrivateLife(state: GameState): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const living = Math.round(toCents(lifestyle.monthlyLivingCost) * state.wageIndexFactor);
  const { undeclaredCash } = state.life.personal;
  const inCash = Math.min(undeclaredCash, living);
  const bill = living - inCash + sumCents(ownedItems(state).map(({ monthlyPayment }) => toCents(monthlyPayment)));
  const paid = Math.min(bill, state.life.personal.savings);
  const settled = moveSavings(updatePersonal(state, { undeclaredCash: undeclaredCash - inCash }), -paid, "Vie courante et crédit privé");
  return paid < bill ? changeEnergy(settled, BROKE_ENERGY) : settled;
}

// ---------------------------------------------------------------------------
// Boutique
// ---------------------------------------------------------------------------

export type PurchaseObstacle = "owned" | "cooldown" | "savings" | "off";

export function purchaseObstacle(state: GameState, item: LifestyleItem): PurchaseObstacle | null {
  const { ownedItemIds, lastBoughtOn, savings } = state.life.personal;
  if (item.kind !== "break" && ownedItemIds.includes(item.id)) return "owned";
  const last = lastBoughtOn[item.id];
  if (last !== undefined && daysBetween(last, state.currentDate) < item.cooldownDays) return "cooldown";
  if (item.daysOff > 0 && state.life.offUntil !== null && state.life.offUntil >= state.currentDate) return "off";
  return savings < toCents(item.price) ? "savings" : null;
}

/** Action du joueur, payée avec son argent privé uniquement. */
export function buyLifestyle(state: GameState, itemId: string): GameState {
  const item = lifestyle.items.find(({ id }) => id === itemId);
  if (item === undefined || purchaseObstacle(state, item) !== null) return state;
  const price = toCents(item.price);
  const { personal } = state.life;
  const bought = moveSavings(
    updatePersonal(state, {
      lastBoughtOn: { ...personal.lastBoughtOn, [item.id]: state.currentDate },
      ownedItemIds: item.kind === "break" ? personal.ownedItemIds : [...personal.ownedItemIds, item.id],
      cushion: personal.cushion + (item.kind === "cushion" ? price : 0),
    }),
    -price,
    item.label,
  );
  return item.daysOff > 0 ? restOwner(bought, item.daysOff, item.energy) : changeEnergy(bought, item.energy);
}

/** Action du joueur : apport privé à l'entreprise, épargne d'abord, puis coussin. */
export function injectSavings(state: GameState, amount: Cents): GameState {
  const { savings, cushion, injected, ownedItemIds } = state.life.personal;
  if (amount <= 0 || amount > savings + cushion || state.company.status === "bankrupt") return state;
  const fromSavings = Math.min(savings, amount);
  const left = cushion - (amount - fromSavings);
  const taken = updatePersonal(moveSavings(state, -fromSavings, "Apport à l'entreprise"), {
    cushion: left,
    injected: injected + amount,
    // Un coussin entièrement utilisé peut être reconstitué.
    ownedItemIds: left > 0 ? ownedItemIds : ownedItemIds.filter((id) => id !== "cushion"),
  });
  return refreshCashPosition(postToBank(taken, "equity", amount, "Apport privé du dirigeant"));
}

// ---------------------------------------------------------------------------
// Dividendes (SRL)
// ---------------------------------------------------------------------------

export interface DividendCapacity {
  /** Test d'actif net : bénéfices clôturés et non distribués, sans toucher aux apports. */
  readonly byNetAssets: Cents;
  /** Test de liquidité : ce qui reste après les dettes connues des douze prochains mois. */
  readonly byLiquidity: Cents;
  readonly maximum: Cents;
  readonly withholdingRate: number;
}

/** null hors SRL, ou en procédure. */
export function dividendCapacity(state: GameState, { law }: EngineConfig): DividendCapacity | null {
  const { company, finances, liabilities, loans, life } = state;
  if (company.legalForm !== "srl" || company.status !== "active") return null;
  const { assets, debts } = balanceSheet(state);
  const closedProfits =
    sumCents(finances.closedFiscalYears.map(({ profitBeforeTax, incomeTax }) => profitBeforeTax - incomeTax)) -
    life.personal.grossDividends;
  const byNetAssets = Math.max(0, Math.min(assets - debts - company.startingEquity - life.personal.injected, closedProfits));

  const horizon = addMonths(state.currentDate, law.dividends.liquidityTestMonths.value, 31);
  const taxKinds = ["vat", "withholding_tax", "social_security", "self_employed_contributions", "corporate_tax", "personal_income_tax"];
  const otherDebts = sumCents(
    // Les dettes fiscales et sociales sont déjà retirées de la trésorerie disponible.
    liabilities.filter(({ status, kind }) => status !== "paid" && !taxKinds.includes(kind)).map(({ amount }) => Math.max(0, amount)),
  );
  const instalments = sumCents(
    loans.flatMap((loan) => loanSchedule(loan).filter(({ dueOn }) => dueOn <= horizon).map(({ payment }) => payment)),
  );
  const byLiquidity = Math.max(0, finances.availableCash - otherDebts - instalments);
  const fiscalYearNumber = yearOf(state.currentDate) - yearOf(company.foundedOn);
  const { withholdingRate, vvprBisRate, vvprBisFromFiscalYear } = law.dividends;
  return {
    byNetAssets,
    byLiquidity,
    maximum: Math.min(byNetAssets, byLiquidity),
    withholdingRate: (fiscalYearNumber >= vvprBisFromFiscalYear.value ? vvprBisRate : withholdingRate).value,
  };
}

/** Action du joueur : dividende brut. Le net part tout de suite, le précompte est dû peu après. */
export function payDividend(state: GameState, gross: Cents, config: EngineConfig): GameState {
  const capacity = dividendCapacity(state, config);
  if (capacity === null || gross <= 0 || gross > capacity.maximum) return state;
  const withheld = applyRate(gross, capacity.withholdingRate);
  const paid = postToBank(state, "dividend", withheld - gross, "Dividende net au dirigeant");
  const owed = addLiability(
    paid,
    "withholding_tax",
    "Précompte mobilier sur dividende",
    withheld,
    addDays(state.currentDate, config.law.dividends.withholdingDueDays.value),
  );
  const { grossDividends } = state.life.personal;
  return refreshCashPosition(
    moveSavings(updatePersonal(owed, { grossDividends: grossDividends + gross }), gross - withheld, "Dividende net"),
  );
}
