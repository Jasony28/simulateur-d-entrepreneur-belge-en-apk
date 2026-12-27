/** Déduit d'un changement d'état les sons, vibrations et résumés à donner au joueur. */
import type { SfxId } from "../data/audioManifest";
import { daysBetween } from "../engine/calendar";
import type { StopReason } from "../engine/fastForward";
import { grossAmount } from "../engine/state";
import type { HapticCue } from "../platform/haptics";
import type { Cents, EventKind, GameState, RandomEvent } from "../types/game";

export interface Feedback {
  readonly sfx: SfxId;
  readonly haptic: HapticCue;
}

const newEvents = (previous: GameState, next: GameState): readonly RandomEvent[] => {
  const known = new Set(previous.events.map(({ id }) => id));
  return next.events.filter(({ id }) => !known.has(id));
};

/** Nouvelles agréables ou personnelles : montrées aussi, sans être critiques. */
const SPOTLIGHT_KINDS: readonly EventKind[] = ["goal_reached", "badge_earned", "good_news", "rival", "team_drama", "owner_health"];

/** Événements apparus à montrer dans une modale. */
export const eventsToShow = (previous: GameState, next: GameState): readonly RandomEvent[] =>
  newEvents(previous, next).filter(({ severity, kind }) => severity === "critical" || SPOTLIGHT_KINDS.includes(kind));

const newPayments = (previous: GameState, next: GameState): readonly Cents[] => {
  const alreadyPaid = new Set(previous.invoices.filter(({ status }) => status === "paid").map(({ id }) => id));
  return next.invoices
    .filter(({ id, status }) => status === "paid" && !alreadyPaid.has(id))
    .map(grossAmount);
};

/** Un seul retour par action : le plus important. */
export function feedbackFor(previous: GameState, next: GameState): Feedback | null {
  const events = newEvents(previous, next);
  const has = (...kinds: readonly EventKind[]): boolean => events.some(({ kind }) => kinds.includes(kind));
  if (has("overdraft_started", "liability_missed", "loan_payment_missed", "formal_notice", "bankruptcy_risk", "bankruptcy")) {
    return { sfx: "sfx_bank_alert", haptic: "overdraft_alert" };
  }
  if (events.some(({ severity }) => severity === "critical")) return { sfx: "sfx_notification", haptic: "error" };
  if (has("quote_signed", "goal_reached", "badge_earned")) return { sfx: "sfx_quote_signed", haptic: "quote_signed" };
  if (newPayments(previous, next).length > 0) return { sfx: "sfx_wire_in", haptic: "wire_in" };
  if (events.some(({ severity }) => severity === "warning")) return { sfx: "sfx_notification", haptic: "tap" };
  return null;
}

export interface PeriodSummary {
  readonly days: number;
  readonly received: Cents;
  readonly signed: number;
  readonly rejected: number;
  /** Pourquoi l'avance s'est arrêtée ; null pour un nombre de jours choisi. */
  readonly stop: { readonly reason: StopReason; readonly label: string | null } | null;
}

export function summarise(previous: GameState, next: GameState, stop: PeriodSummary["stop"] = null): PeriodSummary {
  const events = newEvents(previous, next);
  return {
    days: daysBetween(previous.currentDate, next.currentDate),
    received: newPayments(previous, next).reduce((total, amount) => total + amount, 0),
    signed: events.filter(({ kind }) => kind === "quote_signed").length,
    rejected: events.filter(({ kind }) => kind === "quote_rejected").length,
    stop,
  };
}
