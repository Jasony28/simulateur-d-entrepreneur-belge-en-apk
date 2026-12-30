/** « Avancer jusqu'au prochain événement » : passe les journées calmes et s'arrête net sur ce qui compte. */
import type { EventKind, GameState, LiabilityKind, RandomEvent } from "../types/game";
import { addDays } from "./calendar";
import { forecastCash } from "./forecast";
import { advanceDay, isBlocked } from "./simulation";
import { servableRequests, loadRatio } from "./advisor";
import type { EngineConfig } from "./state";
import { voicemailFor } from "./voicemail";

/** Plafonds proposés dans les réglages. */
export const FAST_FORWARD_CHOICES = [7, 14, 30] as const;
export const DEFAULT_FAST_FORWARD_DAYS = 30;

const STATE_DEBTS: readonly LiabilityKind[] = [
  "vat",
  "withholding_tax",
  "social_security",
  "self_employed_contributions",
  "corporate_tax",
  "personal_income_tax",
];
/** Arrêtent l'avance même sans être critiques. */
const STOPPING_KINDS: readonly EventKind[] = [
  "dilemma",
  "team_drama",
  "good_news",
  "rival",
  "owner_health",
  "quote_counter_offer",
  "project",
];

export type StopReason = "event" | "tax_deadline" | "cash_alert" | "challenge" | "project" | "candidates" | "level_up" | "new_request" | "month_end" | "limit" | "blocked";

export interface FastForwardResult {
  readonly state: GameState;
  readonly daysElapsed: number;
  readonly reason: StopReason;
  /** Ce qui a arrêté l'avance : titre de l'événement ou libellé de l'échéance. */
  readonly label: string | null;
}

const isStopping = (event: RandomEvent, state: GameState): boolean =>
  event.severity === "critical" || STOPPING_KINDS.includes(event.kind) || voicemailFor(event, state.events) !== null;

/** Au-dessus de ce taux d'occupation, une demande de plus n'interrompt pas. */
const ROOM_FOR_REQUESTS = 0.7;

/** Échéance envers l'État à payer demain : le joueur peut encore agir. */
const deadlineTomorrow = ({ liabilities, currentDate }: GameState): string | null =>
  liabilities.find(
    ({ kind, status, dueOn, amount }) =>
      status === "open" && amount > 0 && STATE_DEBTS.includes(kind) && dueOn === addDays(currentDate, 1),
  )?.label ?? null;

const isCashAtRisk = (state: GameState, config: EngineConfig): boolean => forecastCash(state, config).risk === "high";

export function advanceToNextEvent(state: GameState, maxDays: number, config: EngineConfig): FastForwardResult {
  let current = state;
  let wasAtRisk = isCashAtRisk(state, config);
  for (let elapsed = 0; elapsed < maxDays; elapsed += 1) {
    if (isBlocked(current)) return { state: current, daysElapsed: elapsed, reason: "blocked", label: null };
    const known = new Set(current.events.map(({ id }) => id));
    const before = current;
    current = advanceDay(current, config);
    const days = elapsed + 1;
    const next = current;
    if (next.progress.challenge?.result !== before.progress.challenge?.result) {
      return { state: current, daysElapsed: days, reason: "challenge", label: null };
    }
    const event = next.events.find((item) => !known.has(item.id) && isStopping(item, next));
    if (event !== undefined) return { state: current, daysElapsed: days, reason: "event", label: event.title };
    const deadline = deadlineTomorrow(current);
    if (deadline !== null) return { state: current, daysElapsed: days, reason: "tax_deadline", label: deadline };
    const isAtRisk = isCashAtRisk(current, config);
    if (isAtRisk && !wasAtRisk) return { state: current, daysElapsed: days, reason: "cash_alert", label: null };
    wasAtRisk = isAtRisk;
    if (current.projects.offer !== null && before.projects.offer === null) return { state: current, daysElapsed: days, reason: "project", label: null };
    if (current.people.candidates.length > 0 && before.people.search !== null && current.people.search === null) {
      return { state: current, daysElapsed: days, reason: "candidates", label: null };
    }
    if (current.progress.pendingTalents > before.progress.pendingTalents) return { state: current, daysElapsed: days, reason: "level_up", label: null };
    if (current.progress.bulletin !== before.progress.bulletin) return { state: current, daysElapsed: days, reason: "month_end", label: null };
    const hasNewRequest =
      servableRequests(before, config) === 0 && servableRequests(current, config) > 0 && loadRatio(current, config) < ROOM_FOR_REQUESTS;
    if (hasNewRequest) return { state: current, daysElapsed: days, reason: "new_request", label: null };
  }
  return { state: current, daysElapsed: maxDays, reason: "limit", label: null };
}
