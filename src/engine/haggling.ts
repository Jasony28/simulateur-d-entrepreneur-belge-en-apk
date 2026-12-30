/** Négociation au téléphone : quelques arguments, un client de mauvaise humeur, un prix qui monte. */
import { haggling } from "../data/progress";
import type { GameState, Quote, VatTreatment } from "../types/game";
import type { ArgumentId, Personality, PhoneCall } from "../types/progress";
import { declineOpportunity, vatOptions } from "./quotes";
import { isFeasible, roundPrice, serviceOf, winContract } from "./contracts";
import { changeEnergy } from "./life";
import { updateProgress } from "./progress";
import { createDice, type Dice } from "./random";
import type { EngineConfig } from "./state";
import { talentValue } from "./talents";

const CALL_MEMORY = 40;
/** Une bonne réputation fait monter le plafond, jusqu'à 5 % à 100. */
const REPUTATION_RAISE = 0.001;

export const personalityOf = ({ personalityId }: Pick<PhoneCall, "personalityId">): Personality | undefined =>
  haggling.personalities.find(({ id }) => id === personalityId);

export type CallObstacle = "called" | "energy" | "unavailable";

/** Ce qui empêche d'appeler ce client ; null si l'appel est possible. */
export function callObstacle(state: GameState, quote: Quote, config: EngineConfig): CallObstacle | null {
  const service = serviceOf(quote.serviceTemplateId, config);
  if (quote.status !== "draft" || service === undefined || !isFeasible(state, service, config)) return "unavailable";
  if (state.progress.calledQuoteIds.includes(quote.id)) return "called";
  return state.life.energy < haggling.minimumEnergy ? "energy" : null;
}

const say = (dice: Dice, lines: readonly string[]): string => dice.pick(lines) ?? "";

/** Action du joueur : appelle le client. Un seul appel par demande. */
export function startCall(state: GameState, quoteId: string, vatTreatment: VatTreatment, config: EngineConfig): GameState {
  const quote = state.quotes.find(({ id }) => id === quoteId);
  if (quote === undefined || callObstacle(state, quote, config) !== null || !vatOptions(quote, config).includes(vatTreatment)) return state;
  const dice = createDice(state.progress.rngState);
  const personality = dice.pick(haggling.personalities);
  if (personality === undefined) return state;
  const offer = quote.customerCounterOffer ?? quote.marketPrice;
  const raise = Math.max(0, state.company.reputation - 50) * REPUTATION_RAISE;
  const call: PhoneCall = {
    quoteId,
    personalityId: personality.id,
    vatTreatment,
    openingOffer: offer,
    offer,
    ceiling: Math.max(offer, roundPrice(quote.marketPrice * (dice.between(personality.ceiling) + raise))),
    patience: haggling.patience + talentValue(state, "patience"),
    usedArgumentIds: [],
    status: "open",
    lines: [{ isOwn: false, text: say(dice, personality.openings) }],
  };
  return updateProgress(changeEnergy(state, -haggling.energyCost), {
    call,
    rngState: dice.state(),
    calledQuoteIds: [...state.progress.calledQuoteIds, quoteId].slice(-CALL_MEMORY),
  });
}

/** Action du joueur : un argument. Le mauvais lasse vite ; le même deux fois aussi. */
export function argue(state: GameState, argumentId: ArgumentId): GameState {
  const { call, rngState } = state.progress;
  const argument = haggling.arguments.find(({ id }) => id === argumentId);
  const personality = call && personalityOf(call);
  if (!call || call.status !== "open" || argument === undefined || !personality) return state;
  const dice = createDice(rngState);
  const reaction = call.usedArgumentIds.includes(argumentId) ? "weak" : personality.reactions[argumentId];
  const patience = call.patience - haggling.patienceCost[reaction];
  const status = patience < 0 ? "lost" : patience === 0 ? "final" : "open";
  const answers = [
    ...(status === "lost" ? [say(dice, haggling.hangup)] : [say(dice, personality[reaction])]),
    ...(status === "final" ? [say(dice, haggling.final)] : []),
  ];
  const next: PhoneCall = {
    ...call,
    patience: Math.max(0, patience),
    status,
    offer: roundPrice(call.offer + (call.ceiling - call.offer) * haggling.steps[reaction]),
    usedArgumentIds: [...call.usedArgumentIds, argumentId],
    lines: [...call.lines, { isOwn: true, text: argument.line }, ...answers.map((text) => ({ isOwn: false, text }))],
  };
  const answered = updateProgress(state, { call: next, rngState: dice.state() });
  return status === "lost" ? declineOpportunity(answered, call.quoteId) : answered;
}

/** Action du joueur : signe au prix actuel du client. */
export function closeDeal(state: GameState, config: EngineConfig): GameState {
  const { call, rngState } = state.progress;
  const quote = state.quotes.find(({ id }) => id === call?.quoteId);
  if (!call || (call.status !== "open" && call.status !== "final") || quote?.status !== "draft") return state;
  const signed = winContract(state, { ...quote, netPrice: call.offer, vatTreatment: call.vatTreatment }, config);
  if (signed === state) return state;
  const dice = createDice(rngState);
  const lines = [...call.lines, { isOwn: false, text: say(dice, haggling.deal) }];
  return updateProgress(signed, { call: { ...call, status: "signed", lines }, rngState: dice.state() });
}

/** Raccroche : la demande reste ouverte par écrit, mais ce client ne se rappelle pas. */
export const hangUp = (state: GameState): GameState => (state.progress.call === null ? state : updateProgress(state, { call: null }));
