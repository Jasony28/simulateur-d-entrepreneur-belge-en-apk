/** Journal lisible : événements passés, par sujet, avec la décision prise. */
import type { EventKind, GameState, RandomEvent } from "../types/game";

export type HistoryTopic = "all" | "money" | "team" | "customers" | "controls";

const TOPIC_KINDS: Readonly<Record<Exclude<HistoryTopic, "all">, readonly EventKind[]>> = {
  money: [
    "overdraft_started",
    "liability_missed",
    "loan_payment_missed",
    "loan_approved",
    "loan_refused",
    "bankruptcy_risk",
    "bankruptcy",
    "reorganisation",
    "formal_notice",
    "payment_plan",
    "invoice_written_off",
    "price_increase",
    "contribution_regularisation",
    "vat_deadline",
  ],
  team: ["team_drama", "owner_health", "worker_sick", "employee_departure", "wage_indexation", "weather_stop"],
  customers: [
    "good_news",
    "rival",
    "quote_signed",
    "quote_rejected",
    "quote_counter_offer",
    "customer_payment_late",
    "customer_dispute",
    "contract_lost",
    "invoice_written_off",
  ],
  controls: ["dilemma", "social_inspection", "dimona_missing", "tax_inspection", "vat_error", "tachograph", "subcontractor_debt"],
};

export interface HistoryEntry {
  readonly event: RandomEvent;
  /** Libellé du choix fait ; null sans choix, ou s'il est encore attendu. */
  readonly decision: string | null;
}

/** Du plus récent au plus ancien. */
export const eventHistory = ({ events }: GameState, topic: HistoryTopic): readonly HistoryEntry[] =>
  events
    .filter(({ kind }) => topic === "all" || TOPIC_KINDS[topic].includes(kind))
    .map((event) => ({
      event,
      decision: event.choices.find(({ id }) => id === event.chosenOptionId)?.label ?? null,
    }))
    .reverse();
