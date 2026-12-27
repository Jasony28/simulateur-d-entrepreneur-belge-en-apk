/** Montants d'événements à l'échelle de l'entreprise. */
import type { AmountBasis, Cents, EventChoice, GameState, ScaledAmount } from "../types/game";
import { sumCents, toCents } from "./money";
import type { EngineConfig } from "./state";

const AVERAGE_OVER_MONTHS = 3;
/** Arrondi à 10 euros : une facture de garage, pas un calcul. */
const ROUNDING = 1000;

/** Chiffre d'affaires HTVA mensuel moyen, sur les mois clôturés disponibles. */
export function averageMonthlyRevenue({ monthlyMetrics }: GameState): Cents {
  const recent = monthlyMetrics.slice(-AVERAGE_OVER_MONTHS);
  return recent.length === 0 ? 0 : sumCents(recent.map(({ invoicedRevenue }) => invoicedRevenue)) / recent.length;
}

function basisValue(state: GameState, basis: AmountBasis, targetId: string | null, { sector }: EngineConfig): Cents {
  // Valeur à neuf du catalogue : un véhicule en leasing coûte autant à réparer qu'un véhicule acheté.
  const priceOf = (templateId: string): Cents =>
    toCents(sector.assets.find(({ id }) => id === templateId)?.purchasePrice ?? 0);
  switch (basis) {
    case "vehicle_value":
      return priceOf(state.assets.find(({ id }) => id === targetId)?.templateId ?? "");
    case "equipment_value":
      return sumCents(state.assets.filter(({ kind }) => kind !== "vehicle").map(({ templateId }) => priceOf(templateId)));
    case "contract_value":
      return state.contracts.find(({ id }) => id === targetId)?.netPrice ?? 0;
    case "invoice_value":
      return state.invoices.find(({ id }) => id === targetId)?.netAmount ?? 0;
    case "monthly_revenue":
      return averageMonthlyRevenue(state);
  }
}

/** Part de la base choisie, entre un minimum et un maximum. */
export function scaledCents(
  state: GameState,
  { basis, share, min, max }: ScaledAmount,
  targetId: string | null,
  config: EngineConfig,
): Cents {
  const raw = Math.round((basisValue(state, basis, targetId, config) * share) / ROUNDING) * ROUNDING;
  return Math.min(toCents(max), Math.max(toCents(min), raw));
}

/** Ce que coûte un choix tout de suite, HTVA ; 0 s'il ne coûte rien de connu. */
export const choiceCost = (
  state: GameState,
  choice: EventChoice,
  targetId: string | null,
  config: EngineConfig,
): Cents =>
  sumCents(
    choice.effects.map((effect) =>
      effect.kind === "cost" || effect.kind === "liability" ? scaledCents(state, effect.amount, targetId, config) : 0,
    ),
  );
