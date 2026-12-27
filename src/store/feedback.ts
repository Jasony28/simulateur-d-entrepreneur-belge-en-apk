/** Déduit d'un changement d'état les sons, vibrations et résumés à donner au joueur. */
import type { SfxId } from "../data/audioManifest";
import { daysBetween } from "../engine/calendar";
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

/** Événements critiques apparus, à montrer dans une modale. */
export const newCriticalEvents = (previous: GameState, next: GameState): readonly RandomEvent[] =>
  newEvents(previous, next).filter(({ severity }) => severity === "critical");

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
  if (has("quote_signed")) return { sfx: "sfx_quote_signed", haptic: "quote_signed" };
  if (newPayments(previous, next).length > 0) return { sfx: "sfx_wire_in", haptic: "wire_in" };
  if (events.some(({ severity }) => severity === "warning")) return { sfx: "sfx_notification", haptic: "tap" };
  return null;
}

export interface PeriodSummary {
  readonly days: number;
  readonly received: Cents;
  readonly signed: number;
  readonly rejected: number;
}

export function summarise(previous: GameState, next: GameState): PeriodSummary {
  const events = newEvents(previous, next);
  return {
    days: daysBetween(previous.currentDate, next.currentDate),
    received: newPayments(previous, next).reduce((total, amount) => total + amount, 0),
    signed: events.filter(({ kind }) => kind === "quote_signed").length,
    rejected: events.filter(({ kind }) => kind === "quote_rejected").length,
  };
}
