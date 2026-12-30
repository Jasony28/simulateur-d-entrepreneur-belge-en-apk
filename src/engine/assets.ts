/** Matériel : achat, leasing, amortissement et entretien. */
import type { Asset, AssetTemplate, Cents, GameState, ServiceTemplate } from "../types/game";
import { maintenanceCost } from "./fittings";
import { addMonths, isMonthEnd } from "./calendar";
import { exceedsFinancialCapacity } from "./mechanics";
import { toCents } from "./money";
import { buyOnCredit, canAfford, recordExpense, refreshCashPosition, type EngineConfig } from "./state";
import { vatOn } from "./belgianTax";

const MONTHS_PER_YEAR = 12;

/** Matériel exigé par une prestation et que l'entreprise n'a pas encore. */
export function missingAssets(
  state: GameState,
  service: ServiceTemplate,
  { sector }: EngineConfig,
): readonly AssetTemplate[] {
  return sector.assets.filter(
    ({ id }) =>
      service.requiredAssetTemplateIds.includes(id) && !state.assets.some(({ templateId }) => templateId === id),
  );
}

export interface AcquisitionCost {
  /** TVA comprise. */
  readonly total: Cents;
  readonly isAffordable: boolean;
}

/** Prix à payer le jour de l'achat, découvert autorisé compris dans les moyens. */
export function acquisitionCost(state: GameState, template: AssetTemplate, { law }: EngineConfig): AcquisitionCost {
  const net = toCents(template.purchasePrice);
  const total = net + vatOn(net, "standard_21", law);
  return { total, isAffordable: canAfford(state, total) };
}

/** Action du joueur. Sans effet si le leasing n'existe pas ou si la banque ne suit pas. */
export function acquireAsset(
  state: GameState,
  templateId: string,
  financing: Asset["financing"],
  config: EngineConfig,
): GameState {
  const template = config.sector.assets.find(({ id }) => id === templateId);
  if (template === undefined || exceedsFinancialCapacity(state, template, config)) return state;
  const base = {
    id: `asset-${state.nextId}`,
    templateId,
    kind: template.kind,
    label: template.label,
    acquiredOn: state.currentDate,
    condition: 100,
    unavailableUntil: null,
    monthlyRunningCost: toCents(template.monthlyRunningCost),
  };
  const add = (current: GameState, asset: Asset): GameState =>
    refreshCashPosition({ ...current, nextId: current.nextId + 1, assets: [...current.assets, asset] });

  if (financing === "leased") {
    if (template.monthlyLeasePrice === null || template.leaseMonths === null) return state;
    return add(state, {
      ...base,
      financing,
      monthlyPayment: toCents(template.monthlyLeasePrice),
      leaseEndsOn: addMonths(state.currentDate, template.leaseMonths, 31),
    });
  }

  if (!acquisitionCost(state, template, config).isAffordable) return state;
  const price = toCents(template.purchasePrice);
  const owned = add(state, {
    ...base,
    financing,
    purchasePrice: price,
    depreciationMonths: template.depreciationYears * MONTHS_PER_YEAR,
    bookValue: price,
  });
  const bought = buyOnCredit(
    owned,
    { label: template.label, net: price, hasVat: true, dueOn: state.currentDate },
    config.law,
  );
  // Un investissement n'est pas une charge : seul l'amortissement mensuel en sera une.
  return refreshCashPosition(recordExpense(bought, -price));
}

/** Le dernier jour du mois : entretien, loyers, amortissement, fin des leasings. */
export function updateAssets(state: GameState, { law }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const dueOn = state.currentDate;
  const charged = state.assets.reduce((current, asset) => {
    const running = buyOnCredit(
      current,
      { label: `Entretien ${asset.label}`, net: maintenanceCost(state, asset), hasVat: true, dueOn },
      law,
    );
    return asset.financing === "leased"
      ? buyOnCredit(running, { label: `Leasing ${asset.label}`, net: asset.monthlyPayment, hasVat: true, dueOn }, law)
      : recordExpense(running, monthlyDepreciation(asset));
  }, state);
  return {
    ...charged,
    assets: charged.assets
      .filter((asset) => asset.financing === "owned" || asset.leaseEndsOn > dueOn)
      .map((asset) =>
        asset.financing === "owned" ? { ...asset, bookValue: asset.bookValue - monthlyDepreciation(asset) } : asset,
      ),
  };
}

const monthlyDepreciation = (asset: Extract<Asset, { financing: "owned" }>): number =>
  Math.min(asset.bookValue, Math.round(asset.purchasePrice / asset.depreciationMonths));
