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

/** Nouvelles agréables ou personnelles : montrées aussi, sans être critiques. Objectifs et badges défilent sous la scène. */
const SPOTLIGHT_KINDS: readonly EventKind[] = ["good_news", "rival", "team_drama", "owner_health", "project"];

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
  if (has("quote_signed", "project", "goal_reached", "badge_earned")) return { sfx: "sfx_quote_signed", haptic: "quote_signed" };
  if (newPayments(previous, next).length > 0) return { sfx: "sfx_wire_in", haptic: "wire_in" };
  if (events.some(({ severity }) => severity === "warning")) return { sfx: "sfx_notification", haptic: "tap" };
  return null;
}

export type MomentKind = "cash" | "signed" | "lost" | "goal" | "badge";

/** Un fait marquant de la période, montré en une ligne. */
export interface Moment {
  readonly id: string;
  readonly kind: MomentKind;
  readonly label: string;
  readonly amount: Cents | null;
}

function momentsOf(previous: GameState, next: GameState): readonly Moment[] {
  const nameOf = (customerId: string | undefined): string => next.customers.find(({ id }) => id === customerId)?.name ?? "Client";
  const customerOfQuote = (quoteId: string | null): string => nameOf(next.quotes.find(({ id }) => id === quoteId)?.customerId);
  const known = new Set(previous.invoices.filter(({ status }) => status === "paid").map(({ id }) => id));
  const events = newEvents(previous, next);
  const fromEvents = events.flatMap(({ id, kind, title, relatedEntityId }): Moment[] => {
    switch (kind) {
      case "goal_reached":
        return [{ id, kind: "goal", label: title, amount: null }];
      case "badge_earned":
        return [{ id, kind: "badge", label: title, amount: null }];
      case "quote_signed": {
        const contract = next.contracts.find((item) => item.id === relatedEntityId);
        return [{ id, kind: "signed", label: `${nameOf(contract?.customerId)} a signé`, amount: contract?.netPrice ?? null }];
      }
      case "quote_rejected":
        return [{ id, kind: "lost", label: `${customerOfQuote(relatedEntityId)} a dit non`, amount: null }];
      default:
        return [];
    }
  });
  const payments = next.invoices
    .filter(({ id, status }) => status === "paid" && !known.has(id))
    .map((invoice): Moment => ({ id: invoice.id, kind: "cash", label: `${nameOf(invoice.customerId)} a payé`, amount: grossAmount(invoice) }))
    .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
  const order: readonly MomentKind[] = ["goal", "badge", "signed", "cash", "lost"];
  return [...fromEvents, ...payments].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

export interface PeriodSummary {
  readonly moments: readonly Moment[];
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
    moments: momentsOf(previous, next),
    days: daysBetween(previous.currentDate, next.currentDate),
    received: newPayments(previous, next).reduce((total, amount) => total + amount, 0),
    signed: events.filter(({ kind }) => kind === "quote_signed").length,
    rejected: events.filter(({ kind }) => kind === "quote_rejected").length,
    stop,
  };
}
