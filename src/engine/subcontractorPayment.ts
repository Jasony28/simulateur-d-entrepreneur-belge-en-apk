/** Paiement d'un sous-traitant et retenue de l'article 30bis. */
import type { GameState, Subcontract } from "../types/game";
import { subcontractorPayment, type SubcontractorPayment } from "./belgianTax";
import { addDays } from "./calendar";
import { addLiability, refreshCashPosition, type EngineConfig } from "./state";

const SOLIDARITY_DUE_DAYS = 60;

export const replaceSubcontract = (state: GameState, subcontract: Subcontract): GameState => ({
  ...state,
  operations: {
    ...state.operations,
    subcontracts: state.operations.subcontracts.map((existing) =>
      existing.id === subcontract.id ? subcontract : existing,
    ),
  },
});

/** Répartition légale entre sous-traitant, ONSS et fisc. Travaux entre assujettis : pas de TVA facturée. */
export const legalSubcontractorPayment = (
  { netAmount, onssDebt, taxDebt }: Subcontract,
  { law }: EngineConfig,
): SubcontractorPayment => subcontractorPayment(netAmount, 0, { onss: onssDebt, tax: taxDebt, selfEmployed: 0 }, law);

/** Enregistre le paiement. Sans la retenue légale, l'entreprise devient solidaire de la somme omise. */
export function settleSubcontractor(
  state: GameState,
  subcontractId: string,
  withhold: boolean,
  config: EngineConfig,
): GameState {
  const subcontract = state.operations.subcontracts.find(({ id }) => id === subcontractId);
  if (subcontract === undefined || subcontract.status === "settled") return state;
  const legal = legalSubcontractorPayment(subcontract, config);
  const dueOn = addDays(state.currentDate, config.law.invoicing.defaultPaymentTermDays.value);
  const label = `Sous-traitant ${subcontract.name}`;
  const settled = replaceSubcontract(state, { ...subcontract, status: "settled" });
  if (withhold) {
    const paid = addLiability(settled, "supplier", label, legal.paidToSubcontractor, dueOn);
    const toOnss = addLiability(paid, "social_security", "Retenue 30bis ONSS", legal.onssWithheld, dueOn);
    return refreshCashPosition(
      addLiability(toOnss, "withholding_tax", "Retenue 30bis SPF Finances", legal.taxWithheld, dueOn),
    );
  }
  const paid = addLiability(settled, "supplier", label, subcontract.netAmount, dueOn);
  return refreshCashPosition(
    addLiability(
      paid,
      "fine",
      "Responsabilité solidaire 30bis",
      legal.totalWithheld,
      addDays(state.currentDate, SOLIDARITY_DUE_DAYS),
    ),
  );
}
