/** Montants d'événements à l'échelle de l'entreprise. */
import type { AmountBasis, Cents, EventChoice, GameState, ScaledAmount } from "../types/game";
import { isEmployedOn } from "./belgianPayroll";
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
    case "headcount":
      return state.employees.filter((employee) => isEmployedOn(employee, state.currentDate)).length * HEADCOUNT_UNIT;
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

const HEADCOUNT_UNIT = toCents(100);

/** Ce que coûte un choix tout de suite, HTVA ; 0 s'il ne coûte rien de connu. */
export const choiceCost = (
  state: GameState,
  choice: EventChoice,
  targetId: string | null,
  config: EngineConfig,
): Cents =>
  sumCents(
    choice.effects.map((effect) =>
      effect.kind === "cost" || effect.kind === "liability" || effect.kind === "cash_withdrawal" || effect.kind === "padded_invoice" ? scaledCents(state, effect.amount, targetId, config) : 0,
    ),
  );

export interface ChoicePreview {
  readonly cost: Cents;
  /** Vrai si la TVA récupérable s'ajoute au coût. */
  readonly isCostBeforeVat: boolean;
  /** À facturer en plus, HTVA. */
  readonly revenue: Cents;
  readonly energy: number;
  readonly morale: number;
  readonly reputation: number;
  /** Note du chantier, et heures refaites sans les facturer (nettoyage). */
  readonly siteQuality: number;
  readonly reworkHours: number;
  /** Une suite inconnue peut arriver plus tard. */
  readonly isUncertain: boolean;
}

/** Ce que le joueur peut savoir avant de choisir. */
export function previewChoice(state: GameState, choice: EventChoice, targetId: string | null, config: EngineConfig): ChoicePreview {
  const total = (kind: "energy" | "morale" | "reputation" | "site_quality"): number =>
    choice.effects.reduce((sum, effect) => sum + (effect.kind === kind ? effect.delta : 0), 0);
  return {
    cost: choiceCost(state, choice, targetId, config),
    isCostBeforeVat: !choice.effects.some(
      (effect) => effect.kind === "cash_withdrawal" || effect.kind === "liability" || (effect.kind === "cost" && effect.hasVat === false),
    ),
    revenue: sumCents(
      choice.effects.map((effect) => (effect.kind === "bonus_invoice" ? scaledCents(state, effect.amount, targetId, config) : 0)),
    ),
    energy: total("energy"),
    morale: total("morale"),
    reputation: total("reputation"),
    siteQuality: total("site_quality"),
    reworkHours: Math.round(
      choice.effects.reduce((sum, effect) => sum + (effect.kind === "site_rework" ? effect.share : 0), 0) *
        (state.contracts.find(({ id }) => id === targetId)?.requiredHours ?? 0),
    ),
    isUncertain: choice.effects.some(({ kind }) => kind === "schedule"),
  };
}
