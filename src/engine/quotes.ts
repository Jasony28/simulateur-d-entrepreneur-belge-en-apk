/** Devis : prix, conditions, chance d'accord et négociation avec le client. */
import type { BillingModel, Cents, GameState, Quote, Rate, SectorConfig, VatTreatment } from "../types/game";
import { advertisingTrust } from "./advertising";
import { fittingValue } from "./fittings";
import { vatRate } from "./belgianTax";
import { addDays, nextBusinessDay } from "./calendar";
import { canFollowFuel, customerName, isFeasible, replaceQuote, roundPrice, serviceOf, winContract } from "./contracts";
import { changeRivalForm, isExhausted } from "./life";
import { mechanicOf } from "./mechanics";
import { counterOfferSeverity } from "./pacing";
import { createDice } from "./random";
import { changeReputation, raiseEvent, type EngineConfig } from "./state";
import { talentValue } from "./talents";

// Réglages d'équilibrage de la négociation.
const TERM_PENALTY_PER_DAY = 0.004;
const TERM_BONUS_PER_DAY = 0.002;
/** Un dirigeant épuisé négocie moins bien. */
const EXHAUSTION_PENALTY = 0.07;
/** Un client déjà content signe plus volontiers. */
const LOYALTY_BONUS = 0.12;
const LOYAL_STARS = 4;
const REVISION_CLAUSE_PENALTY = 0.03;
/** Part des refus qui deviennent une contre-offre. */
const COUNTER_OFFER_SHARE = 0.4;
const MAX_ROUNDS = 2;
/** Temps laissé pour répondre à une contre-offre qui n'interrompt pas la partie. */
const COUNTER_OFFER_VALIDITY_DAYS = 10;
/** Le client fait ce chemin depuis son budget vers votre prix. */
const CUSTOMER_CONCESSION = 0.35;
const GOODWILL = 0.15;
const FOLLOW_UP_DAYS = { min: 1, max: 3 };
const STRONG_RIVAL = 55;
/** Au-delà de ce multiple du prix du marché, un refus nuit à la réputation. */
const EXCESSIVE_PRICE_FACTOR = 1.25;

/** Marges proposées en un geste. */
export const MARGIN_CHOICES: readonly Rate[] = [0.1, 0.2, 0.3, 0.4];

/** Prix HTVA qui laisse cette marge sur le prix de vente, arrondi à 5 euros. */
export const priceForMargin = ({ estimatedCost }: Quote, margin: Rate): Cents =>
  roundPrice(estimatedCost / (1 - margin));

export const marginOf = ({ estimatedCost }: Quote, netPrice: Cents): Rate =>
  netPrice <= 0 ? 0 : (netPrice - estimatedCost) / netPrice;

/** Ce que le joueur choisit avant d'envoyer son devis. */
export type QuoteTerms = Pick<Quote, "netPrice" | "vatTreatment" | "depositRate" | "paymentTermDays" | "hasIndexation">;

/** Régimes de TVA proposés au joueur ; un seul quand le secteur ne laisse pas de choix. */
export const vatOptions = (quote: Quote, { sector }: EngineConfig): readonly VatTreatment[] =>
  mechanicOf(sector, "renovation_vat") === undefined || quote.vatTreatment === "franchise"
    ? [quote.vatTreatment]
    : ["renovation_6", "standard_21", "reverse_charge"];

export const depositOptions = (quote: Quote, { sector }: EngineConfig): readonly number[] =>
  serviceBilling(quote, sector) === "one_off" ? (mechanicOf(sector, "site_deposit")?.rates ?? [0]) : [0];

/** Délais de paiement possibles : négociables entre entreprises, fixes pour les autres clients. */
export function termOptions(state: GameState, quote: Quote, { law }: EngineConfig): readonly number[] {
  const isBusiness = state.customers.find(({ id }) => id === quote.customerId)?.kind === "business";
  if (!isBusiness) return [quote.requestedTermDays];
  const { defaultPaymentTermDays, maxPaymentTermDays } = law.invoicing;
  const [shortest, longest] = [defaultPaymentTermDays.value, maxPaymentTermDays.value];
  return [shortest, (shortest + longest) / 2, longest];
}

/** Clause possible : révision annuelle d'un contrat récurrent, carburant dans le transport. */
export type IndexationClause = "annual_revision" | "fuel" | "annual_revision_and_fuel";

export function indexationClause(state: GameState, quote: Quote, config: EngineConfig): IndexationClause | null {
  const isRecurring = serviceBilling(quote, config.sector) === "monthly_recurring";
  const followsFuel = canFollowFuel(state, quote, config);
  if (isRecurring && followsFuel) return "annual_revision_and_fuel";
  if (isRecurring) return "annual_revision";
  return followsFuel ? "fuel" : null;
}

const serviceBilling = ({ serviceTemplateId }: Quote, { services }: SectorConfig): BillingModel | undefined =>
  services.find(({ id }) => id === serviceTemplateId)?.billing;

/** Client déjà servi, et content. */
export const isLoyalCustomer = ({ clientele }: GameState, customerId: string): boolean =>
  clientele.contacts.some(({ customer, stars }) => customer.id === customerId && stars >= LOYAL_STARS);

/** Chance que le client signe à ces conditions, entre 0 et 1. Il compare des prix TVA comprise. */
export function acceptanceProbability(state: GameState, quote: Quote, terms: QuoteTerms, config: EngineConfig): number {
  const { law, sector } = config;
  const { baseAcceptance, priceSensitivity } = sector.market;
  const reputationEffect = (state.company.reputation - 50) / 200;
  const vatEffect = (1 + vatRate(terms.vatTreatment, law)) / (1 + vatRate(quote.vatTreatment, law));
  const priceEffect = priceSensitivity * ((terms.netPrice * vatEffect) / quote.marketPrice - 1);
  const depositEffect = terms.depositRate * (mechanicOf(sector, "site_deposit")?.acceptancePenalty ?? 0);
  const extraDays = terms.paymentTermDays - quote.requestedTermDays;
  const termEffect = extraDays * (extraDays < 0 ? TERM_PENALTY_PER_DAY : TERM_BONUS_PER_DAY);
  const probability =
    baseAcceptance +
    reputationEffect -
    priceEffect -
    depositEffect +
    termEffect -
    clauseEffect(state, quote, terms, config) +
    talentValue(state, "acceptance") +
    (isLoyalCustomer(state, quote.customerId) ? LOYALTY_BONUS : 0) +
    advertisingTrust(state) +
    fittingValue(state, "acceptance") -
    (isExhausted(state) ? EXHAUSTION_PENALTY : 0);
  return Math.min(0.98, Math.max(0.02, probability));
}

function clauseEffect(state: GameState, quote: Quote, { hasIndexation }: QuoteTerms, config: EngineConfig): number {
  const clause = indexationClause(state, quote, config);
  if (!hasIndexation || clause === null) return 0;
  const fuel = clause === "annual_revision" ? 0 : (mechanicOf(config.sector, "fuel_clause")?.acceptancePenalty ?? 0);
  return fuel + (clause === "fuel" ? 0 : REVISION_CLAUSE_PENALTY);
}

/** Demande encore ouverte, sans réponse du joueur et réalisable avec les moyens en place. */
function answerableQuote(state: GameState, quoteId: string, config: EngineConfig): Quote | null {
  const quote = state.quotes.find(({ id }) => id === quoteId);
  const service = quote && serviceOf(quote.serviceTemplateId, config);
  if (quote?.status !== "draft" || service === undefined) return null;
  return isFeasible(state, service, config) ? quote : null;
}

/** Action du joueur : envoie un devis à ses conditions. Le client répond après quelques jours. */
export function sendQuote(state: GameState, quoteId: string, terms: QuoteTerms, config: EngineConfig): GameState {
  const quote = answerableQuote(state, quoteId, config);
  if (quote === null || terms.netPrice <= 0) return state;
  const isOffered =
    vatOptions(quote, config).includes(terms.vatTreatment) &&
    depositOptions(quote, config).includes(terms.depositRate) &&
    termOptions(state, quote, config).includes(terms.paymentTermDays) &&
    (!terms.hasIndexation || indexationClause(state, quote, config) !== null);
  if (!isOffered) return state;
  // Tiré maintenant : `quote.vatTreatment` garde encore le régime légal, base de la comparaison du client.
  const acceptance = acceptanceProbability(state, quote, terms, config);
  return awaitDecision(state, { ...quote, ...terms, acceptance }, config.sector.market.decisionDays, config);
}

function awaitDecision(
  state: GameState,
  quote: Quote,
  delay: { readonly min: number; readonly max: number },
  { law }: EngineConfig,
): GameState {
  const dice = createDice(state.rngState);
  const decisionOn = nextBusinessDay(addDays(state.currentDate, dice.integer(delay)), law);
  const validUntil = decisionOn > quote.validUntil ? decisionOn : quote.validUntil;
  return replaceQuote({ ...state, rngState: dice.state() }, { ...quote, status: "sent", decisionOn, validUntil });
}

/** Action du joueur : accepte le budget du client, le contrat est signé aussitôt. */
export function acceptCustomerOffer(
  state: GameState,
  quoteId: string,
  config: EngineConfig,
  vatTreatment?: VatTreatment,
): GameState {
  const quote = answerableQuote(state, quoteId, config);
  if (quote === null || quote.customerCounterOffer === null) return state;
  const chosen = vatTreatment ?? quote.vatTreatment;
  if (!vatOptions(quote, config).includes(chosen)) return state;
  return winContract(state, { ...quote, netPrice: quote.customerCounterOffer, vatTreatment: chosen }, config);
}

export function declineOpportunity(state: GameState, quoteId: string): GameState {
  const quote = state.quotes.find(({ id }) => id === quoteId);
  return quote?.status === "draft" ? replaceQuote(state, { ...quote, status: "rejected" }) : state;
}

/** Les clients répondent aux devis envoyés : accord, contre-offre ou refus. */
export function decideQuotes(state: GameState, config: EngineConfig): GameState {
  return state.quotes
    .filter(({ status, decisionOn }) => status === "sent" && decisionOn !== null && decisionOn <= state.currentDate)
    .reduce((current, quote) => {
      const dice = createDice(current.rngState);
      const roll = dice.roll();
      const acceptance = quote.acceptance ?? 0;
      const rolled = { ...current, rngState: dice.state() };
      if (roll < acceptance) return winContract(rolled, quote, config);
      const wantsToNegotiate = roll < acceptance + (1 - acceptance) * COUNTER_OFFER_SHARE;
      const counter = wantsToNegotiate ? counterOffer(quote) : null;
      return counter === null ? rejectQuote(rolled, quote) : raiseCounterOffer(rolled, counter);
    }, state);
}

function rejectQuote(state: GameState, quote: Quote): GameState {
  const isExcessive = quote.netPrice > quote.marketPrice * EXCESSIVE_PRICE_FACTOR;
  const rejected = replaceQuote(state, { ...quote, status: "rejected" });
  const name = customerName(state, quote.customerId);
  // Un rival en forme rafle les devis perdus, et s'en nourrit.
  const { rival } = state.life;
  const isTaken = !isExcessive && rival.name !== "" && rival.form >= STRONG_RIVAL;
  const lost = isTaken ? changeRivalForm(rejected, 1) : rejected;
  return raiseEvent(isExcessive ? changeReputation(lost, -1) : lost, {
    kind: "quote_rejected",
    severity: "info",
    title: "Devis refusé",
    body: isExcessive
      ? `${name} juge votre prix excessif et le dit autour de lui.`
      : isTaken
        ? `${name} a choisi ${rival.name}.`
        : `${name} a choisi un autre prestataire.`,
    relatedEntityId: quote.id,
  });
}

/** Demande du client : son délai si vous l'avez réduit, sinon un prix plus bas. null s'il n'a rien à demander. */
function counterOffer(quote: Quote): Quote | null {
  if (quote.negotiationRound >= MAX_ROUNDS) return null;
  const negotiating = { ...quote, status: "negotiating" as const, negotiationRound: quote.negotiationRound + 1 };
  const budget = quote.customerCounterOffer ?? quote.marketPrice;
  if (quote.netPrice > budget) {
    const price = roundPrice(budget + (quote.netPrice - budget) * CUSTOMER_CONCESSION);
    if (price < quote.netPrice) return { ...negotiating, customerCounterOffer: price, counterTermDays: null };
  }
  return quote.paymentTermDays < quote.requestedTermDays
    ? { ...negotiating, customerCounterOffer: quote.netPrice, counterTermDays: quote.requestedTermDays }
    : null;
}

function raiseCounterOffer(state: GameState, quote: Quote): GameState {
  const name = customerName(state, quote.customerId);
  const isAboutTerm = quote.counterTermDays !== null;
  const canInsist = quote.negotiationRound < MAX_ROUNDS;
  const answer = (id: "accept" | "halfway" | "refuse", label: string) => ({
    id,
    label,
    effects: [{ kind: "negotiate_quote" as const, answer: id }],
  });
  const answerBy = addDays(state.currentDate, COUNTER_OFFER_VALIDITY_DAYS);
  const validUntil = answerBy > quote.validUntil ? answerBy : quote.validUntil;
  return raiseEvent(replaceQuote(state, { ...quote, validUntil }), {
    kind: "quote_counter_offer",
    severity: counterOfferSeverity(state),
    title: "Contre-offre du client",
    body: isAboutTerm
      ? `${name} accepte votre prix, mais veut payer à ${quote.counterTermDays} jours au lieu de ${quote.paymentTermDays}.`
      : `${name} est intéressé, mais propose ce prix HTVA :`,
    amount: quote.customerCounterOffer,
    relatedEntityId: quote.id,
    choices: [
      answer("accept", "Accepter et signer"),
      ...(canInsist
        ? [answer("halfway", isAboutTerm ? "Proposer un délai intermédiaire" : "Relancer à mi-chemin")]
        : []),
      answer("refuse", "Refuser"),
    ],
  });
}

/** Réponse du joueur à une contre-offre. */
export function negotiateQuote(
  state: GameState,
  quoteId: string,
  answer: "accept" | "halfway" | "refuse",
  config: EngineConfig,
): GameState {
  const quote = state.quotes.find(({ id }) => id === quoteId);
  if (quote?.status !== "negotiating") return state;
  const price = quote.customerCounterOffer ?? quote.netPrice;
  const term = quote.counterTermDays ?? quote.paymentTermDays;
  switch (answer) {
    case "accept":
      return winContract(state, { ...quote, netPrice: price, paymentTermDays: term }, config);
    case "refuse":
      return replaceQuote(state, { ...quote, status: "rejected" });
    case "halfway": {
      const terms: QuoteTerms = {
        ...quote,
        netPrice: roundPrice((quote.netPrice + price) / 2),
        paymentTermDays: Math.round((quote.paymentTermDays + term) / 2),
      };
      const acceptance = Math.min(0.98, acceptanceProbability(state, quote, terms, config) + GOODWILL);
      return awaitDecision(state, { ...quote, ...terms, acceptance }, FOLLOW_UP_DAYS, config);
    }
  }
}
