/** Produits, papier, linge, stockage et blanchisserie. */
import type { CleaningConfig, CleaningFacility, CleaningProductRange, CleaningSite, FacilityId, ProductRangeId, SupplyId, ZoneId } from "../../types/cleaning";
import type { Cents, ClientContract, GameState } from "../../types/game";
import { addDays, isBusinessDay, isMonthEnd, monthOf } from "../calendar";
import { activityIn } from "../contracts";
import { applyRate, toCents } from "../money";
import { buyOnCredit, refreshCashPosition, type EngineConfig } from "../state";
import {
  addToLog,
  BUSINESS_DAYS_PER_MONTH,
  contextOf,
  deepServiceOf,
  ownsAsset,
  runningSites,
  updateCleaning,
  updateSite,
  visitsPerMonth,
  type CleaningContext,
} from "./core";

export const SUPPLY_LABELS: Readonly<Record<SupplyId, string>> = {
  products: "Produits",
  hygiene: "Papier et savon",
  linen: "Linge propre",
};

export const SUPPLY_IDS: readonly SupplyId[] = ["products", "hygiene", "linen"];

export const rangeOf = (deep: CleaningConfig, id: ProductRangeId): CleaningProductRange => {
  const range = deep.ranges.find((item) => item.id === id) ?? deep.ranges[0];
  if (range === undefined) throw new Error("Aucune gamme de produits");
  return range;
};

export const facilityOf = ({ cleaning, deep }: CleaningContext): CleaningFacility => {
  const facility = deep.facilities.find(({ id }) => id === cleaning.facility.id) ?? deep.facilities[0];
  if (facility === undefined) throw new Error("Aucun lieu de stockage");
  return facility;
};

/** La blanchisserie ne tourne que dans un dépôt équipé. */
export const hasLaundry = (state: GameState, context: CleaningContext): boolean =>
  facilityOf(context).allowsLaundry && ownsAsset(state, context.deep.settings.laundry.assetId);

/** Unités de produit pour une heure de travail, gaspillage compris. */
export function productUnitsPerHour(state: GameState, { cleaning, deep }: CleaningContext): number {
  const isDosed = ownsAsset(state, deep.settings.supplies.doserAssetId);
  return 1 + (isDosed ? 0 : rangeOf(deep, cleaning.range).wasteWithoutDoser);
}

/** Prix normal d'une unité, livraison à part. */
export function unitCost(state: GameState, supply: SupplyId, context: CleaningContext): Cents {
  const { cleaning, deep } = context;
  const { supplies, laundry } = deep.settings;
  const discount = 1 - facilityOf(context).bulkDiscount;
  switch (supply) {
    case "products":
      return toCents(rangeOf(deep, cleaning.range).costPerHour) * discount * state.wageIndexFactor;
    case "hygiene":
      return toCents(supplies.hygieneUnitCost) * discount * state.wageIndexFactor;
    case "linen":
      return laundry.linenUnitKg * laundryCostPerKg(state, context);
  }
}

export const laundryCostPerKg = (state: GameState, context: CleaningContext): Cents => {
  const { inHouseCostPerKg, externalCostPerKg } = context.deep.settings.laundry;
  return toCents(hasLaundry(state, context) ? inHouseCostPerKg : externalCostPerKg) * state.wageIndexFactor;
};

/** Papier et savon par mois quand ils sont inclus. */
export const hygieneUnits = (site: Pick<CleaningSite, "surface" | "includesHygiene">, deep: CleaningConfig): number =>
  site.includesHygiene ? site.surface * deep.settings.supplies.hygienePerSquareMetre : 0;

/** Colis de linge par mois. Un contrat d'avant le module garde le linge fourni par le client. */
export function linenUnits(site: CleaningSite, deep: CleaningConfig): number {
  if (site.labourPrice === null) return 0;
  const kilograms = (deepServiceOf(deep, site.serviceId)?.linenKgPerVisit ?? 0) * visitsPerMonth(site);
  return kilograms / deep.settings.laundry.linenUnitKg;
}

const supplyShare = (contract: ClientContract, state: GameState, config: EngineConfig): number =>
  contract.billing === "monthly_recurring" ? activityIn(contract, monthOf(state.currentDate), config) / BUSINESS_DAYS_PER_MONTH : 0;

/** Besoin d'un jour ouvrable normal, tous chantiers compris. */
export function dailyUsage(state: GameState, config: EngineConfig): Readonly<Record<SupplyId, number>> {
  const usage = { products: 0, hygiene: 0, linen: 0 };
  const context = contextOf(state, config);
  if (context === null) return usage;
  const perHour = productUnitsPerHour(state, context);
  for (const { contract, site } of runningSites(state, context.deep)) {
    const share = supplyShare(contract, state, config);
    usage.products += (contract.requiredHours * (site.visitsPerWeek === 0 ? 1 / 5 : share)) * perHour;
    usage.hygiene += hygieneUnits(site, context.deep) * share;
    usage.linen += linenUnits(site, context.deep) * share;
  }
  return usage;
}

/** Une journée de travail sur un chantier puise dans le stock ; ce qui manque s'achète en dépannage. */
export function consumeSupplies(state: GameState, contract: ClientContract, site: CleaningSite, hours: number, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || hours <= 0) return state;
  const { cleaning, deep } = context;
  const share = supplyShare(contract, state, config);
  const needed: Record<SupplyId, number> = {
    products: hours * productUnitsPerHour(state, context),
    hygiene: hygieneUnits(site, deep) * share,
    linen: linenUnits(site, deep) * share,
  };
  const stock = { ...cleaning.stock };
  let emergency = 0;
  for (const supply of SUPPLY_IDS) {
    const missing = Math.max(0, needed[supply] - stock[supply]);
    stock[supply] = Math.max(0, stock[supply] - needed[supply]);
    emergency += missing * unitCost(state, supply, context) * deep.settings.supplies.emergencyPriceFactor;
  }
  const used = updateCleaning(state, { stock });
  if (emergency <= 0) return used;
  const cost = Math.round(emergency);
  const bought = buyOnCredit(used, { label: "Dépannage de produits", net: cost, hasVat: true, dueOn: state.currentDate }, config.law);
  const marked = updateSite(bought, site.quoteId, (current) => ({
    ...current,
    qualityMemory: Math.max(-20, current.qualityMemory + deep.settings.supplies.stockOutQuality),
  }));
  return addToLog(marked, site.quoteId, { stockOutDays: 1, extraCosts: cost });
}

const onOrder = ({ cleaning }: CleaningContext, supply: SupplyId): number =>
  cleaning.orders.filter((order) => order.supply === supply).reduce((total, { units }) => total + units, 0);

export const freeCapacity = (context: CleaningContext, supply: SupplyId): number =>
  Math.max(0, facilityOf(context).capacity[supply] - context.cleaning.stock[supply] - onOrder(context, supply));

/** Commande groupée : une seule livraison, payable à trente jours. */
function placeOrder(state: GameState, wanted: Partial<Record<SupplyId, number>>, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const lines = SUPPLY_IDS.flatMap((supply) => {
    const units = Math.floor(Math.min(wanted[supply] ?? 0, freeCapacity(context, supply)));
    return units <= 0 ? [] : [{ supply, units }];
  });
  if (lines.length === 0) return state;
  const goods = lines.reduce((total, { supply, units }) => total + units * unitCost(state, supply, context), 0);
  const net = Math.round(goods) + toCents(facilityOf(context).deliveryFee);
  const { leadDays } = context.deep.settings.supplies;
  const arrival = (supply: SupplyId): string =>
    addDays(state.currentDate, supply === "linen" && hasLaundry(state, context) ? 1 : leadDays);
  const dueOn = addDays(state.currentDate, config.law.invoicing.defaultPaymentTermDays.value);
  const bought = buyOnCredit(state, { label: "Commande de produits et linge", net, hasVat: true, dueOn }, config.law);
  return updateCleaning(bought, {
    orders: [...context.cleaning.orders, ...lines.map((line) => ({ ...line, arrivesOn: arrival(line.supply) }))],
  });
}

/** Unités à commander pour tenir un mois, dans la place disponible. */
export function suggestedOrder(state: GameState, supply: SupplyId, config: EngineConfig): number {
  const context = contextOf(state, config);
  if (context === null) return 0;
  const month = dailyUsage(state, config)[supply] * BUSINESS_DAYS_PER_MONTH;
  return Math.floor(Math.min(freeCapacity(context, supply), Math.max(0, month - context.cleaning.stock[supply] - onOrder(context, supply))));
}

/** Action du joueur : commande de quoi tenir un mois. */
export const restock = (state: GameState, supply: SupplyId, config: EngineConfig): GameState =>
  refreshCashPosition(placeOrder(state, { [supply]: suggestedOrder(state, supply, config) }, config));

/** Chaque jour : livraisons, puis réapprovisionnement automatique sous le seuil. */
export function receiveAndReorder(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const { cleaning, deep } = context;
  const { currentDate } = state;
  const arrived = cleaning.orders.filter(({ arrivesOn }) => arrivesOn <= currentDate);
  const stock = { ...cleaning.stock };
  for (const { supply, units } of arrived) stock[supply] = Math.min(facilityOf(context).capacity[supply], stock[supply] + units);
  const received = arrived.length === 0
    ? state
    : updateCleaning(state, { stock, orders: cleaning.orders.filter(({ arrivesOn }) => arrivesOn > currentDate) });
  if (!cleaning.isAutoRestock || !isBusinessDay(currentDate, config.law)) return received;
  const current = contextOf(received, config);
  if (current === null) return received;
  const usage = dailyUsage(received, config);
  const isLow = (supply: SupplyId): boolean => {
    const threshold = Math.min(facilityOf(current).capacity[supply] * 0.6, usage[supply] * deep.settings.supplies.reorderDays);
    return usage[supply] > 0 && current.cleaning.stock[supply] + onOrder(current, supply) < threshold;
  };
  if (!SUPPLY_IDS.some(isLow)) return received;
  // Une livraison sert à tout : on complète aussi ce qui n'est pas encore bas.
  return placeOrder(received, Object.fromEntries(SUPPLY_IDS.map((supply) => [supply, suggestedOrder(received, supply, config)])), config);
}

/** Action du joueur. */
export const setProductRange = (state: GameState, range: ProductRangeId): GameState => updateCleaning(state, { range });
export const setAutoRestock = (state: GameState, isAutoRestock: boolean): GameState => updateCleaning(state, { isAutoRestock });

/** Action du joueur : change de lieu ou de zone. Le stock en trop est perdu. */
export function moveFacility(state: GameState, id: FacilityId, zone: ZoneId, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const target = context?.deep.facilities.find((item) => item.id === id);
  if (context === null || target === undefined) return state;
  const { stock } = context.cleaning;
  const kept = Object.fromEntries(SUPPLY_IDS.map((supply) => [supply, Math.min(stock[supply], target.capacity[supply])]));
  // Le premier loyer se paie à l'entrée ; un simple changement de zone reste au même prix.
  const rent = id === context.cleaning.facility.id ? 0 : toCents(target.monthlyRent);
  const moved = updateCleaning(state, { facility: { id, zone }, stock: kept as Record<SupplyId, number> });
  return refreshCashPosition(
    buyOnCredit(moved, { label: `Entrée ${target.label.toLowerCase()}`, net: rent, hasVat: true, dueOn: state.currentDate }, config.law),
  );
}

/** Fin de mois : loyer du stockage et lavage des microfibres. */
export function chargeLogistics(state: GameState, workedHours: number, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isMonthEnd(state.currentDate)) return state;
  const facility = facilityOf(context);
  const dueOn = state.currentDate;
  const rented = buyOnCredit(state, { label: facility.label, net: toCents(facility.monthlyRent), hasVat: true, dueOn }, config.law);
  return buyOnCredit(
    rented,
    { label: "Lavage des microfibres", net: Math.round(workedHours * microfibreCostPerHour(state, context)), hasVat: true, dueOn },
    config.law,
  );
}

export const microfibreCostPerHour = (state: GameState, context: CleaningContext): Cents =>
  applyRate(laundryCostPerKg(state, context) * 100, context.deep.settings.laundry.microfibreKgPerHour) / 100;
