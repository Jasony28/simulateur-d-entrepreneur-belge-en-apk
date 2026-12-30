/** Défis : un départ imposé, un but, une date limite et jusqu'à trois étoiles. */
import { challenges } from "../data/challenges";
import type { GameState, IsoDate } from "../types/game";
import type { Challenge } from "../types/progress";
import { addDays, addMonths, daysBetween } from "./calendar";
import { metricValue } from "./career";
import { openForBusiness } from "./contracts";
import { sumCents, toCents } from "./money";
import { createNewGame } from "./newGame";
import { updateProgress } from "./progress";
import { addLiability, changeReputation, refreshCashPosition, type EngineConfig } from "./state";

export const challengeOf = (id: string | undefined): Challenge | undefined => challenges.find((item) => item.id === id);

/** Dernier jour pour réussir en `months` mois. */
const dateAfter = (startedOn: IsoDate, months: number): IsoDate => addMonths(startedOn, months, Number(startedOn.slice(8, 10)));

export function startChallenge(challenge: Challenge, startDate: IsoDate, seed: number, config: EngineConfig): GameState {
  const { companyName, legalForm, region, sectorId, startingEquity, reputation, debts } = challenge;
  const created = createNewGame(
    { companyName, legalForm, region, sectorId, startDate, startingEquity: toCents(startingEquity), seed },
    config.law,
  );
  const reputed = changeReputation(created, reputation - created.company.reputation);
  const indebted = debts.reduce(
    (state, { label, amount, dueInDays }) => addLiability(state, "supplier", label, toCents(amount), addDays(startDate, dueInDays)),
    openForBusiness(reputed, config),
  );
  return refreshCashPosition(updateProgress(indebted, { challenge: { id: challenge.id, startedOn: startDate, result: null } }));
}

/** L'argent apporté ou emprunté ne compte pas : le défi mesure ce que l'entreprise a gagné. */
function challengeValue(state: GameState, { metric }: Challenge, config: EngineConfig): number {
  const value = metricValue(state, metric, config);
  if (metric !== "available_cash") return value;
  const borrowed = sumCents(state.loans.map(({ outstanding }) => outstanding)) + state.life.personal.injected;
  // La réserve ne couvre que l'État : les fournisseurs à payer se déduisent ici.
  const suppliers = sumCents(state.liabilities.filter(({ kind, status }) => kind === "supplier" && status !== "paid").map(({ amount }) => amount));
  // L'acompte d'un grand chantier n'est pas encore gagné.
  const advances = sumCents(state.contracts.filter(({ billing, status }) => billing === "milestones" && (status === "planned" || status === "active")).map(({ depositInvoiced }) => depositInvoiced));
  return value - Math.round((borrowed + suppliers + advances) / 100);
}

export interface ChallengeView {
  readonly challenge: Challenge;
  /** Entre 0 et le but. */
  readonly value: number;
  readonly result: { readonly stars: number; readonly on: IsoDate } | null;
  readonly deadline: IsoDate;
  readonly daysLeft: number;
  /** Étoiles si le but était atteint aujourd'hui. */
  readonly starsNow: number;
}

function starsOn(date: IsoDate, startedOn: IsoDate, { months }: Challenge): number {
  return [months.limit, months.silver, months.gold].filter((limit) => date <= dateAfter(startedOn, limit)).length;
}

/** null en partie libre. */
export function challengeView(state: GameState, config: EngineConfig): ChallengeView | null {
  const run = state.progress.challenge;
  const challenge = challengeOf(run?.id);
  if (run === null || challenge === undefined) return null;
  const { currentDate, company } = state;
  const deadline = dateAfter(run.startedOn, challenge.months.limit);
  const isLost = run.result === null && company.status !== "active" && company.status !== "judicial_reorganisation";
  return {
    challenge,
    value: Math.min(challenge.target, Math.max(0, challengeValue(state, challenge, config))),
    result: run.result ?? (isLost ? { stars: 0, on: currentDate } : null),
    deadline,
    daysLeft: Math.max(0, daysBetween(currentDate, deadline)),
    starsNow: starsOn(currentDate, run.startedOn, challenge),
  };
}

/** Chaque soir : le but est-il atteint, ou le délai dépassé ? */
export function judgeChallenge(state: GameState, config: EngineConfig): GameState {
  const run = state.progress.challenge;
  const challenge = challengeOf(run?.id);
  if (run === null || run.result !== null || challenge === undefined) return state;
  const stars = starsOn(state.currentDate, run.startedOn, challenge);
  const isBankrupt = state.company.status === "bankrupt";
  const isReached = !isBankrupt && stars > 0 && challengeValue(state, challenge, config) >= challenge.target;
  const isOver = isBankrupt || state.currentDate >= dateAfter(run.startedOn, challenge.months.limit);
  if (!isReached && !isOver) return state;
  return updateProgress(state, { challenge: { ...run, result: { stars: isReached ? stars : 0, on: state.currentDate } } });
}
