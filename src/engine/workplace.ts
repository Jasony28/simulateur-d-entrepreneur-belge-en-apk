/** Locaux : acheter un aménagement, l'amortir, et s'occuper du chien. */
import { workplaceConfig } from "../data/workplace";
import type { Cents, GameState, IsoDate } from "../types/game";
import type { Fitting, FittingId, FittingTemplate, Workplace } from "../types/workplace";
import { vatOn } from "./belgianTax";
import { addDays, isMonthEnd } from "./calendar";
import { hasFitting } from "./fittings";
import { changeEnergy } from "./life";
import { toCents } from "./money";
import { companyStage } from "./progress";
import { buyOnCredit, canAfford, changeReputation, recordExpense, refreshCashPosition, spentToday, type EngineConfig } from "./state";

const { depreciationMonths, dog: dogRules } = workplaceConfig;
export const { fittings: fittingTemplates, stageTitles } = workplaceConfig;
export const { names: dogNames, energy: dogEnergy } = dogRules;

export const createWorkplace = (): Workplace => ({ fittings: [], dog: null });

const updateWorkplace = (state: GameState, changes: Partial<Workplace>): GameState => ({
  ...state,
  workplace: { ...state.workplace, ...changes },
});

export type FittingObstacle = "owned" | "stage" | "cash";

export function fittingObstacle(state: GameState, { id, stage, price }: FittingTemplate, { law }: EngineConfig): FittingObstacle | null {
  if (hasFitting(state, id)) return "owned";
  if (companyStage(state) < stage) return "stage";
  const net = toCents(price);
  return canAfford(state, net + vatOn(net, "standard_21", law)) ? null : "cash";
}

const THIN_CASH = 500_000;
/** Argent réellement disponible après l'achat et ceux du jour, prix TVA comprise pour les achats du jour. */
export function cashAfterFitting(state: GameState, { price }: FittingTemplate): { readonly left: Cents; readonly isThin: boolean } {
  const left = state.finances.availableCash - spentToday(state) - toCents(price);
  return { left, isThin: left < THIN_CASH };
}

/** Action du joueur. `dogName` ne sert que pour le chien. */
export function buyFitting(state: GameState, id: FittingId, config: EngineConfig, dogName: string = dogNames[0] ?? ""): GameState {
  const template = fittingTemplates.find((item) => item.id === id);
  if (template === undefined || fittingObstacle(state, template, config) !== null) return state;
  const { title, price: euros, effects } = template;
  const price = toCents(euros);
  const isInvestment = euros >= workplaceConfig.expensedBelow;
  const paid = buyOnCredit(state, { label: title, net: price, hasVat: true, dueOn: state.currentDate }, config.law);
  // Un investissement n'est pas une charge : seul son amortissement en sera une.
  const booked = isInvestment ? recordExpense(paid, -price) : paid;
  const reputation = effects.reduce((total, { kind, value }) => total + (kind === "reputation" ? value : 0), 0);
  const known = reputation === 0 ? booked : changeReputation(booked, reputation);
  const fitting: Fitting = { id, boughtOn: state.currentDate, price, bookValue: isInvestment ? price : 0 };
  return refreshCashPosition(
    updateWorkplace(known, {
      fittings: [...state.workplace.fittings, fitting],
      dog: id === "dog" ? { name: dogName, pettedOn: null, pets: 0 } : state.workplace.dog,
    }),
  );
}

const monthlyDepreciation = ({ price, bookValue }: Fitting): Cents => Math.min(bookValue, Math.round(price / depreciationMonths));

/** Frais mensuels des aménagements, HTVA : café, croquettes. */
export const workplaceMonthlyCost = (state: GameState): Cents =>
  fittingTemplates.reduce((total, { id, monthly }) => total + (hasFitting(state, id) ? toCents(monthly) : 0), 0);

/** Le dernier jour du mois : frais courants et amortissement. */
export function runWorkplace(state: GameState, { law }: EngineConfig): GameState {
  const { currentDate, workplace } = state;
  if (workplace.fittings.length === 0 || !isMonthEnd(currentDate)) return state;
  const charged = fittingTemplates
    .filter(({ id, monthly }) => monthly > 0 && hasFitting(state, id))
    .reduce((current, { title, monthly }) => buyOnCredit(current, { label: title, net: toCents(monthly), hasVat: true, dueOn: currentDate }, law), state);
  const depreciated = workplace.fittings.reduce((current, fitting) => recordExpense(current, monthlyDepreciation(fitting)), charged);
  return updateWorkplace(depreciated, {
    fittings: workplace.fittings.map((fitting) => ({ ...fitting, bookValue: fitting.bookValue - monthlyDepreciation(fitting) })),
  });
}

/** Prochaine caresse qui repose vraiment ; null sans chien ou si c'est déjà possible. */
export function dogBusyUntil({ workplace, currentDate }: GameState): IsoDate | null {
  const pettedOn = workplace.dog?.pettedOn ?? null;
  if (pettedOn === null) return null;
  const free = addDays(pettedOn, dogRules.everyDays);
  return free > currentDate ? free : null;
}

/** Action du joueur : une pause avec le chien rend un peu d'énergie. */
export function petDog(state: GameState): GameState {
  const { dog } = state.workplace;
  if (dog === null || dogBusyUntil(state) !== null) return state;
  return changeEnergy(updateWorkplace(state, { dog: { ...dog, pettedOn: state.currentDate, pets: dog.pets + 1 } }), dogEnergy);
}

/** Ce que le chien a fait lors de la dernière pause ; null avant la première. */
export function dogMoment({ workplace }: GameState): string | null {
  const { dog } = workplace;
  if (dog === null || dog.pets === 0) return null;
  return `${dog.name} ${dogRules.moments[(dog.pets - 1) % dogRules.moments.length] ?? ""}`;
}
