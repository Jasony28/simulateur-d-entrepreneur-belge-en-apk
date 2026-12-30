/** Clients en retard : rappel, mise en demeure avec intérêts, puis recouvrement. */
import type { Cents, GameState, Invoice, LawConfig } from "../types/game";
import { addDays, daysBetween, nextBusinessDay } from "./calendar";
import { applyRate, toCents } from "./money";
import { createDice } from "./random";
import {
  addAccruals,
  buyOnCredit,
  changeReputation,
  grossAmount,
  raiseEvent,
  recordExpense,
  refreshCashPosition,
  type EngineConfig,
} from "./state";

const DAYS_PER_YEAR = 365;
const DAYS_BETWEEN_STEPS = 7;
/** Équilibrage : chance qu'un client qui ne paie pas spontanément réagisse à chaque étape. */
const RESPONSE_CHANCE = { reminder: 0.3, formal_notice: 0.5, collection: 0.6 } as const;
const RESPONSE_DAYS = { min: 3, max: 10 };
const COLLECTION_FEE_RATE = 0.12;

export type CollectionStep = keyof typeof RESPONSE_CHANCE;
const STEPS: readonly CollectionStep[] = ["reminder", "formal_notice", "collection"];

/** Prochaine étape possible ; null si la facture n'est pas en retard ou si toutes les étapes sont faites. */
export const nextCollectionStep = ({ status, remindersSent }: Invoice): CollectionStep | null =>
  status === "overdue" ? (STEPS[remindersSent] ?? null) : null;

/** Jour à partir duquel l'étape suivante est permise. */
export const nextStepAllowedOn = ({ lastReminderOn, dueOn }: Invoice): string =>
  lastReminderOn === null ? dueOn : addDays(lastReminderOn, DAYS_BETWEEN_STEPS);

/** Intérêts et indemnité forfaitaire dus par un client professionnel ou public ; 0 pour les autres. */
export function lateChargesFor(state: GameState, invoice: Invoice, law: LawConfig): Cents {
  const customer = state.customers.find(({ id }) => id === invoice.customerId);
  if (customer?.kind !== "business" && customer?.kind !== "public") return 0;
  const days = Math.max(0, daysBetween(invoice.dueOn, state.currentDate));
  const { lateInterestRate, lateFixedCompensation } = law.invoicing;
  const interest = Math.round((grossAmount(invoice) * lateInterestRate.value * days) / DAYS_PER_YEAR);
  return interest + toCents(lateFixedCompensation.value);
}

const replaceInvoice = (state: GameState, invoice: Invoice): GameState => ({
  ...state,
  invoices: state.invoices.map((existing) => (existing.id === invoice.id ? invoice : existing)),
});

/** Action du joueur : passe à l'étape suivante du recouvrement. */
export function pursueInvoice(state: GameState, invoiceId: string, { law }: EngineConfig): GameState {
  const invoice = state.invoices.find(({ id }) => id === invoiceId);
  const step = invoice && nextCollectionStep(invoice);
  if (invoice === undefined || step === null || step === undefined) return state;
  if (state.currentDate < nextStepAllowedOn(invoice)) return state;

  const dice = createDice(state.rngState);
  const hasResponded = dice.roll() < RESPONSE_CHANCE[step];
  const promisedOn = nextBusinessDay(addDays(state.currentDate, dice.integer(RESPONSE_DAYS)), law);
  const { expectedPaymentOn } = invoice;
  // Un client qui comptait payer plus tard avance son virement s'il réagit.
  const paymentOn =
    hasResponded && (expectedPaymentOn === null || expectedPaymentOn > promisedOn) ? promisedOn : expectedPaymentOn;
  const charges = step === "formal_notice" ? lateChargesFor(state, invoice, law) : 0;
  const pursued: Invoice = {
    ...invoice,
    remindersSent: invoice.remindersSent + 1,
    lastReminderOn: state.currentDate,
    adjustment: invoice.adjustment + charges,
    expectedPaymentOn: paymentOn,
  };
  const next = recordExpense(replaceInvoice({ ...state, rngState: dice.state() }, pursued), -charges);
  if (step === "reminder") return refreshCashPosition(next);
  if (step === "formal_notice") return refreshCashPosition(changeReputation(next, -1));

  const charged = buyOnCredit(
    next,
    {
      label: "Frais de recouvrement",
      net: applyRate(grossAmount(pursued), COLLECTION_FEE_RATE),
      hasVat: true,
      dueOn: state.currentDate,
    },
    law,
  );
  return refreshCashPosition(paymentOn === null ? writeOff(charged, pursued) : charged);
}

/** Factures échues qu'un simple rappel, gratuit, peut encore débloquer aujourd'hui. */
export const remindable = ({ invoices, currentDate }: GameState): readonly Invoice[] =>
  invoices.filter((invoice) => invoice.status === "overdue" && nextCollectionStep(invoice) === "reminder" && nextStepAllowedOn(invoice) <= currentDate);

/** Un rappel aimable à chaque retardataire ; jamais de mise en demeure sans décision du joueur. */
export const remindAll = (state: GameState, config: EngineConfig): GameState =>
  remindable(state).reduce((next, { id }) => pursueInvoice(next, id, config), state);

/** Créance perdue : la TVA facturée se récupère, le reste devient une charge. */
export function writeOff(state: GameState, invoice: Invoice): GameState {
  const lost = replaceInvoice(state, { ...invoice, status: "written_off" });
  const expensed = recordExpense(
    addAccruals(lost, { outputVat: -invoice.vatAmount }),
    grossAmount(invoice) - invoice.vatAmount,
  );
  return raiseEvent(expensed, {
    kind: "invoice_written_off",
    severity: "critical",
    title: "Facture perdue",
    body: `Le client de la facture ${invoice.number} est insolvable. La TVA est récupérée, le reste est une perte.`,
    amount: grossAmount(invoice) - invoice.vatAmount,
    relatedEntityId: invoice.id,
  });
}

/** Remise commerciale après un litige, TVA comprise. */
export function issueCreditNote(state: GameState, invoiceId: string, share: number): GameState {
  const invoice = state.invoices.find(({ id }) => id === invoiceId);
  if (invoice === undefined || (invoice.status !== "open" && invoice.status !== "overdue")) return state;
  const net = applyRate(invoice.netAmount, share);
  const vat = applyRate(invoice.vatAmount, share);
  // La TVA de la facture baisse aussi : une perte ultérieure ne la récupère pas deux fois.
  const credited = replaceInvoice(state, {
    ...invoice,
    vatAmount: invoice.vatAmount - vat,
    adjustment: invoice.adjustment - net,
  });
  return recordExpense(addAccruals(credited, { outputVat: -vat }), net);
}
