/** Rythme des alertes : espace les sollicitations répétées, jamais les vraies urgences. */
import type { EventKind, EventSeverity, GameState, IsoDate, RandomEvent } from "../types/game";
import { daysBetween } from "./calendar";

/** Jours entre deux interruptions du même type, selon la situation de l'entreprise. */
const COUNTER_OFFER_SPACING = { calm: 7, crisis: 21 };
const CONTRACT_LOST_SPACING = { calm: 7, crisis: 21 };
const SUPPLIER_NOTICE_SPACING = { calm: 0, crisis: 21 };
/** Jours sans nouvel aléa facultatif après un autre. */
const HAZARD_SPACING = { calm: 4, crisis: 21 };
const CRISIS_VOICE_FACTOR = 3;
const CRISIS_MEMORY_DAYS = 45;

const CRISIS_KINDS: readonly EventKind[] = ["liability_missed", "loan_payment_missed", "formal_notice", "bankruptcy_risk"];
/** Contrôles : jamais reportés. */
const INSPECTION_KINDS: readonly EventKind[] = ["social_inspection", "tax_inspection"];

/** PRJ ouverte, compte à découvert ou dettes échues impayées. */
export const isInCrisis = ({ company, finances, liabilities }: GameState): boolean =>
  company.status === "judicial_reorganisation" ||
  finances.bankBalance < 0 ||
  liabilities.some(({ status, isFrozen }) => status === "overdue" && !isFrozen);

const spacingFor = (state: GameState, { calm, crisis }: typeof HAZARD_SPACING): number =>
  isInCrisis(state) ? crisis : calm;

const interruptedSince = (state: GameState, days: number, matches: (event: RandomEvent) => boolean): boolean =>
  state.events.some(
    (event) =>
      event.severity === "critical" && matches(event) && daysBetween(event.raisedOn, state.currentDate) < days,
  );

/** Une contre-offre de trop attend dans les alertes au lieu d'arrêter le temps. */
export const counterOfferSeverity = (state: GameState): EventSeverity =>
  interruptedSince(state, spacingFor(state, COUNTER_OFFER_SPACING), ({ kind }) => kind === "quote_counter_offer")
    ? "warning"
    : "critical";

/** Pertes de contrats en série : la première interrompt, les suivantes restent dans les alertes. */
export const contractLostSeverity = (state: GameState): EventSeverity =>
  interruptedSince(state, spacingFor(state, CONTRACT_LOST_SPACING), ({ kind }) => kind === "contract_lost")
    ? "warning"
    : "critical";

/** Mise en demeure : l'administration interrompt toujours, les fournisseurs une fois par période de crise. */
export const formalNoticeSeverity = (state: GameState, isSupplier: boolean): EventSeverity =>
  isSupplier &&
  interruptedSince(state, spacingFor(state, SUPPLIER_NOTICE_SPACING), ({ kind }) => kind === "formal_notice")
    ? "warning"
    : "critical";

/** Histoires de stories.ts : elles ont leur propre rythme et ne retardent pas les aléas. */
const STORY_KINDS: readonly EventKind[] = ["dilemma", "team_drama", "good_news", "rival", "owner_health", "goal_reached", "badge_earned"];

/** Vrai si un aléa facultatif doit attendre ; un contrôle ONSS ou TVA n'attend jamais. */
export const isHazardPostponed = (state: GameState, kind: EventKind): boolean =>
  !INSPECTION_KINDS.includes(kind) &&
  interruptedSince(
    state,
    spacingFor(state, HAZARD_SPACING),
    ({ templateId, kind: past }) => templateId !== null && !INSPECTION_KINDS.includes(past) && !STORY_KINDS.includes(past),
  );

/** Allonge le silence d'une voix répétée pendant une crise. */
export const voiceSpacing = (cooldownDays: number, events: readonly RandomEvent[], on: IsoDate): number =>
  events.some(({ kind, raisedOn }) => {
    const age = daysBetween(raisedOn, on);
    return CRISIS_KINDS.includes(kind) && age >= 0 && age < CRISIS_MEMORY_DAYS;
  })
    ? cooldownDays * CRISIS_VOICE_FACTOR
    : cooldownDays;

/** Vrai si l'événement attend encore une réponse utile : une contre-offre expirée n'en attend plus. */
export const isAwaitingAnswer = (state: GameState, event: RandomEvent): boolean =>
  event.choices.length > 0 &&
  event.chosenOptionId === null &&
  (event.kind !== "quote_counter_offer" ||
    state.quotes.some(({ id, status }) => id === event.relatedEntityId && status === "negotiating"));
