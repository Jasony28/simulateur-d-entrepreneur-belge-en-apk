/** Avis des clients servis, réponses du joueur et rappel des anciens clients. */
import { clienteleConfig } from "../data/clientele";
import type { Cents, ClientContract, GameState, Rate } from "../types/game";
import type { Clientele, Contact, ReplyId, Review } from "../types/clientele";
import { runAds, updateClientele } from "./advertising";
import { addDays, daysBetween } from "./calendar";
import { addOpportunityFrom, serviceOf } from "./contracts";
import { changeEnergy } from "./life";
import { applyRate, toCents } from "./money";
import { createDice, type Dice } from "./random";
import { buyOnCredit, canAfford, changeReputation, refreshCashPosition, type EngineConfig } from "./state";

const REVIEW_SHARE: Rate = 0.65;
const REVIEW_LIMIT = 30;
const CONTACT_LIMIT = 24;
/** Un client régulier donne son avis après trois mois. */
const RECURRING_REVIEW_DAYS = 90;
const BASE_SCORE = 4.4;
const SCORE_NOISE = { min: -1.1, max: 0.9 };
const LATE_SCORE = 1.8;
const REWORK_SCORE = 0.8;
/** Dix pour cent plus cher que le marché coûte 0,3 étoile. */
const PRICE_SCORE = 3;

export const HAPPY_STARS = 4;
const TACT_ENERGY = 3;
const GESTURE = { share: 0.05, min: 50, max: 600 };
const IRONY_REPUTATION = 3;
export const callEnergy = 2;
const CALL_EVERY_DAYS = 120;
const REST_AFTER_SERVICE_DAYS = 30;
const CALL_SUCCESS: Readonly<Record<number, Rate>> = { 4: 0.35, 5: 0.5 };

export const { replies } = clienteleConfig;

/** Les contrats déjà terminés d'une ancienne partie ne donnent pas tous un avis le même jour. */
export const createClientele = (seed: number, contracts: readonly ClientContract[]): Clientele => ({
  rngState: (seed ^ 0x71f3a9b5) >>> 0,
  ads: [],
  reviews: [],
  contacts: [],
  judgedIds: contracts.filter(({ status }) => status === "completed").map(({ id }) => id),
  comebacks: 0,
  lastCall: null,
});

// ---------------------------------------------------------------------------
// Avis
// ---------------------------------------------------------------------------

const isReadyToJudge = (state: GameState, { status, billing, startsOn }: ClientContract): boolean =>
  status === "completed" || (status === "active" && billing === "monthly_recurring" && daysBetween(startsOn, state.currentDate) >= RECURRING_REVIEW_DAYS);

function starsOf(state: GameState, contract: ClientContract, dice: Dice): number {
  const { billing, endsOn, reworkHours, priceRatio, quality } = contract;
  const noise = dice.between(SCORE_NOISE);
  const service =
    billing === "monthly_recurring"
      ? (quality - 80) / 15
      : -(endsOn !== null && endsOn < state.currentDate ? LATE_SCORE : 0) - ((reworkHours ?? 0) > 0 ? REWORK_SCORE : 0);
  return Math.min(5, Math.max(1, Math.round(BASE_SCORE + noise + service - (priceRatio - 1) * PRICE_SCORE)));
}

function judge(state: GameState, contract: ClientContract): GameState {
  const { clientele, currentDate } = state;
  const customer = state.customers.find(({ id }) => id === contract.customerId);
  const judgedIds = [...clientele.judgedIds, contract.id];
  if (customer === undefined) return updateClientele(state, { judgedIds });
  const dice = createDice(clientele.rngState);
  const stars = starsOf(state, contract, dice);
  const isPublished = dice.roll() < REVIEW_SHARE;
  const isLate = contract.billing !== "monthly_recurring" && contract.endsOn !== null && contract.endsOn < currentDate;
  const recentTexts = clientele.reviews.slice(-4).map(({ text }) => text);
  const texts = isLate && stars <= 3 ? clienteleConfig.lateReviews : clienteleConfig.reviews[String(stars) as "1"];
  const fresh = texts.filter((text) => !recentTexts.includes(text));
  const text = dice.pick(fresh.length > 0 ? fresh : texts) ?? "";
  const review: Review = { id: `review-${contract.id}`, customerName: customer.name, on: currentDate, stars, text, price: contract.netPrice, reply: null };
  // Un même nom ne figure qu'une fois dans le carnet : pour le joueur, c'est la même personne.
  const previous = clientele.contacts.find((contact) => contact.customer.name === customer.name);
  const contact: Contact = { customer, stars, serviceId: contract.serviceTemplateId, servedOn: previous?.servedOn ?? currentDate, calledOn: previous?.calledOn ?? null };
  return updateClientele(state, {
    rngState: dice.state(),
    judgedIds,
    reviews: isPublished ? [...clientele.reviews, review].slice(-REVIEW_LIMIT) : clientele.reviews,
    contacts: [...clientele.contacts.filter((item) => item !== previous), contact].slice(-CONTACT_LIMIT),
  });
}

/** Chaque jour : publicités, puis avis des clients servis. Sans action du joueur, rien d'autre ne change. */
export function runClientele(state: GameState, config: EngineConfig): GameState {
  const advertised = runAds(state, config);
  const judged = new Set(advertised.clientele.judgedIds);
  const ready = advertised.contracts.filter((contract) => !judged.has(contract.id) && isReadyToJudge(advertised, contract));
  const next = ready.reduce(judge, advertised);
  const known = new Set(next.contracts.map(({ id }) => id));
  const judgedIds = next.clientele.judgedIds.filter((id) => known.has(id));
  return judgedIds.length === next.clientele.judgedIds.length ? next : updateClientele(next, { judgedIds });
}

/** Avis à trois étoiles ou moins, sans réponse, du plus récent au plus ancien. */
export const openComplaints = ({ clientele }: GameState): readonly Review[] =>
  clientele.reviews.filter(({ stars, reply }) => stars < HAPPY_STARS && reply === null).reverse();

const RECENT_COMPLAINT_DAYS = 21;
/** Critique sévère, récente et sans réponse, à signaler au joueur. */
export const urgentComplaint = (state: GameState): Review | undefined =>
  openComplaints(state).find(({ stars, on }) => stars <= 2 && daysBetween(on, state.currentDate) <= RECENT_COMPLAINT_DAYS);

export const gestureCost = ({ price }: Review): Cents =>
  Math.min(toCents(GESTURE.max), Math.max(toCents(GESTURE.min), applyRate(price, GESTURE.share)));

export function canReply(state: GameState, review: Review, id: ReplyId): boolean {
  if (review.reply !== null || review.stars >= HAPPY_STARS) return false;
  if (id === "tact") return state.life.energy >= TACT_ENERGY;
  return id !== "gesture" || canAfford(state, gestureCost(review));
}

/** Action du joueur : une seule réponse par avis. */
export function replyToReview(state: GameState, reviewId: string, id: ReplyId, config: EngineConfig): GameState {
  const review = state.clientele.reviews.find((item) => item.id === reviewId);
  const template = replies.find((item) => item.id === id);
  if (review === undefined || template === undefined || !canReply(state, review, id)) return state;
  const dice = createDice(state.clientele.rngState);
  const isWon = dice.roll() < template.success;
  const stars = id === "gesture" ? HAPPY_STARS : id === "tact" && isWon ? review.stars + 1 : review.stars;
  const answered: Review = { ...review, stars, reply: { id, outcome: isWon ? template.won : template.lost } };
  const next = updateClientele(state, {
    rngState: dice.state(),
    reviews: state.clientele.reviews.map((item) => (item.id === reviewId ? answered : item)),
  });
  if (id === "tact") return changeEnergy(next, -TACT_ENERGY);
  if (id === "irony") return changeReputation(next, isWon ? IRONY_REPUTATION : -IRONY_REPUTATION);
  const purchase = { label: `Geste commercial ${review.customerName}`, net: gestureCost(review), hasVat: false, dueOn: state.currentDate };
  return refreshCashPosition(buyOnCredit(next, purchase, config.law));
}

// ---------------------------------------------------------------------------
// Anciens clients
// ---------------------------------------------------------------------------

/** Clients contents, les mieux servis d'abord. */
export const happyContacts = ({ clientele }: GameState): readonly Contact[] =>
  [...clientele.contacts].reverse().filter(({ stars }) => stars >= HAPPY_STARS).sort((a, b) => b.stars - a.stars);

/** Premier jour où ce client peut être rappelé. */
export function callableOn({ servedOn, calledOn }: Contact): string {
  const rested = addDays(servedOn, REST_AFTER_SERVICE_DAYS);
  const again = calledOn === null ? rested : addDays(calledOn, CALL_EVERY_DAYS);
  return again > rested ? again : rested;
}

export const canCall = (state: GameState, contact: Contact): boolean =>
  callableOn(contact) <= state.currentDate && state.life.energy >= callEnergy && contact.stars >= HAPPY_STARS && state.company.status === "active";

/** Action du joueur : rappelle un ancien client, qui a peut-être du travail. */
export function callCustomer(state: GameState, customerId: string, config: EngineConfig): GameState {
  const contact = state.clientele.contacts.find(({ customer }) => customer.id === customerId);
  if (contact === undefined || !canCall(state, contact)) return state;
  const { clientele, currentDate } = state;
  const dice = createDice(clientele.rngState);
  const wants = dice.roll() < (CALL_SUCCESS[contact.stars] ?? 0);
  const tired = changeEnergy(state, -callEnergy);
  const asked = wants ? addOpportunityFrom(tired, contact.customer, config) : tired;
  const isInterested = asked !== tired;
  const text = dice.pick(isInterested ? clienteleConfig.calls.yes : clienteleConfig.calls.no) ?? "";
  return updateClientele(asked, {
    rngState: dice.state(),
    contacts: clientele.contacts.map((item) => (item === contact ? { ...item, calledOn: currentDate } : item)),
    comebacks: clientele.comebacks + (isInterested ? 1 : 0),
    lastCall: { name: contact.customer.name, isInterested, text },
  });
}

export const serviceLabelOf = ({ serviceId }: Contact, config: EngineConfig): string => serviceOf(serviceId, config)?.label ?? "";
