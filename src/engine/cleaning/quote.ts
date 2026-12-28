/** Fiche technique d'un chantier et devis : cadence, temps, trajets, coûts et marge horaire réelle. */
import type { CleaningConfig, CleaningGear, CleaningService, CleaningSite, PaceId, SlotId, ZoneId } from "../../types/cleaning";
import type { Cents, GameState, Quote, Rate } from "../../types/game";
import { applyRate, toCents } from "../money";
import { createDice, type Dice } from "../random";
import { missingAssets } from "../assets";
import { replaceQuote, roundPrice, serviceOf } from "../contracts";
import type { EngineConfig } from "../state";
import { costPerKilometre, employerMultiplier, loadedHourlyCost, premiumGross } from "./costs";
import {
  contextOf,
  deepServiceOf,
  emptyLog,
  ownsAsset,
  updateCleaning,
  updateSite,
  visitsPerMonth,
  WEEKS_PER_MONTH,
} from "./core";
import { expectedTravel, type SiteTravel } from "./planning";
import { hygieneUnits, linenUnits, microfibreCostPerHour, productUnitsPerHour, unitCost } from "./supplies";

const MAXIMUM_TIME_SAVED = 0.25;
const HYGIENE_REQUEST_SHARE = 0.3;
const SURFACE_ROUNDING = 5;

// ---------------------------------------------------------------------------
// Fiche technique
// ---------------------------------------------------------------------------

function pickWeighted<T extends string>(dice: Dice, weights: Readonly<Partial<Record<T, number>>>, fallback: T): T {
  const entries = Object.entries(weights) as [T, number][];
  let remaining = dice.roll() * entries.reduce((total, [, weight]) => total + weight, 0);
  return entries.find(([, weight]) => (remaining -= weight) < 0)?.[0] ?? fallback;
}

/** Matériel possédé et utile à ce chantier. */
export const usefulGear = (state: GameState, site: Pick<CleaningSite, "floorId" | "serviceId">, deep: CleaningConfig): readonly CleaningGear[] =>
  deep.gear.filter(
    ({ assetId, floorIds, serviceIds }) =>
      ownsAsset(state, assetId) &&
      (floorIds.length === 0 || floorIds.includes(site.floorId)) &&
      (serviceIds.length === 0 || serviceIds.includes(site.serviceId)),
  );

const paceOf = (deep: CleaningConfig, id: PaceId) => deep.paces.find((pace) => pace.id === id);

/** Part du temps standard réellement nécessaire, selon le rythme choisi et le matériel. */
export function timeFactor(state: GameState, site: Pick<CleaningSite, "floorId" | "serviceId" | "pace">, deep: CleaningConfig): number {
  const saved = usefulGear(state, site, deep).reduce((total, { timeSaved }) => total + timeSaved, 0);
  return (paceOf(deep, site.pace)?.hours ?? 1) * (1 - Math.min(MAXIMUM_TIME_SAVED, saved));
}

export const siteHours = (state: GameState, site: CleaningSite, deep: CleaningConfig): number =>
  Math.max(0.5, Math.round(site.standardHours * timeFactor(state, site, deep) * 10) / 10);

/** Cadence de référence de ces locaux, avant matériel et rythme. */
const ratedSpeed = (service: CleaningService, floorId: string, clutterId: string, deep: CleaningConfig): number =>
  service.squareMetresPerHour *
  (deep.floors.find(({ id }) => id === floorId)?.rate ?? 1) *
  (deep.clutters.find(({ id }) => id === clutterId)?.rate ?? 1);

interface SiteDraft {
  readonly quoteId: string;
  readonly service: CleaningService;
  readonly standardHours: number;
  readonly labourPrice: Cents | null;
  readonly slot?: SlotId;
  readonly zone?: ZoneId;
}

/** Tire les locaux qui correspondent à ce volume d'heures. */
export function drawSite(dice: Dice, { quoteId, service, standardHours, labourPrice, slot, zone }: SiteDraft, deep: CleaningConfig): CleaningSite {
  const floorId = dice.pick(service.floorIds) ?? "hard";
  const clutterId = dice.pick(deep.clutters)?.id ?? "normal";
  const drawnSlot = pickWeighted<SlotId>(dice, service.slots, "morning");
  const drawnZone = pickWeighted<ZoneId>(dice, service.zones, "centre");
  // Un gros volume impose plus de passages, un petit moins.
  const affordable = service.visitsPerWeek.filter(
    (visits) => visits > 0 && standardHours / (visits * WEEKS_PER_MONTH) >= 0.75,
  );
  const visitsPerWeek = service.visitsPerWeek.includes(0)
    ? 0
    : (affordable.find((visits) => standardHours / (visits * WEEKS_PER_MONTH) <= deep.settings.maximumHoursPerVisit) ??
      affordable.at(-1) ??
      service.visitsPerWeek[0] ??
      1);
  const perVisit = visitsPerWeek === 0 ? standardHours : standardHours / (visitsPerWeek * WEEKS_PER_MONTH);
  const surface = perVisit * ratedSpeed(service, floorId, clutterId, deep);
  const wantsHygiene = dice.roll() < HYGIENE_REQUEST_SHARE;
  return {
    quoteId,
    serviceId: service.serviceId,
    surface: Math.max(SURFACE_ROUNDING, Math.round(surface / SURFACE_ROUNDING) * SURFACE_ROUNDING),
    floorId,
    clutterId,
    visitsPerWeek,
    slot: slot ?? drawnSlot,
    zone: zone ?? drawnZone,
    pace: "normal",
    includesHygiene: wantsHygiene && canIncludeHygiene(service),
    standardHours,
    labourPrice,
    quality: deep.settings.quality.base,
    qualityMemory: 0,
    renegotiatedOn: null,
    log: emptyLog,
    history: [],
  };
}

export const canIncludeHygiene = (service: CleaningService): boolean =>
  !service.visitsPerWeek.includes(0) && service.linenKgPerVisit === 0;

// ---------------------------------------------------------------------------
// Devis technique
// ---------------------------------------------------------------------------

export interface TechnicalQuote {
  /** Cadence obtenue, matériel et rythme compris. */
  readonly squareMetresPerHour: number;
  readonly onSiteHours: number;
  readonly travel: SiteTravel;
  readonly wageCost: Cents;
  readonly travelWageCost: Cents;
  readonly premiumCost: Cents;
  readonly suppliesCost: Cents;
  readonly vehicleCost: Cents;
  readonly totalCost: Cents;
  readonly margin: Cents;
  readonly marginRate: Rate;
  /** Ce que rapporte chaque heure payée, trajets compris. */
  readonly hourlyMargin: Cents;
}

interface SiteUsage {
  readonly onSiteHours: number;
  readonly travel: SiteTravel;
  readonly travelHours: number;
  readonly kilometres: number;
  /** Part du mois : 1 pour un mois normal ou une mission entière. */
  readonly share: number;
}

/** Coûts d'un chantier pour des heures et des trajets donnés, HTVA. */
export function siteCosts(state: GameState, site: CleaningSite, usage: SiteUsage, config: EngineConfig) {
  const context = contextOf(state, config);
  const service = context && deepServiceOf(context.deep, site.serviceId);
  if (context === null || !service) return { wageCost: 0, travelWageCost: 0, premiumCost: 0, suppliesCost: 0, vehicleCost: 0 };
  const { deep } = context;
  const hourly = loadedHourlyCost(state, deep, config);
  const { onSiteHours, travelHours, kilometres, share, travel } = usage;
  const supplies =
    onSiteHours * (productUnitsPerHour(state, context) * unitCost(state, "products", context) + microfibreCostPerHour(state, context)) +
    share * (hygieneUnits(site, deep) * unitCost(state, "hygiene", context) + linenUnits(site, deep) * unitCost(state, "linen", context));
  return {
    wageCost: Math.round(onSiteHours * hourly),
    travelWageCost: Math.round(travelHours * hourly),
    premiumCost: Math.round(premiumGross(state, site, service, onSiteHours, deep, config) * employerMultiplier(config)),
    suppliesCost: Math.round(supplies),
    vehicleCost: Math.round(kilometres * costPerKilometre(state, travel, deep, config.law)),
  };
}

/** Devis technique complet, par mois ou pour la mission, avec les moyens actuels de l'entreprise. */
export function technicalQuote(state: GameState, site: CleaningSite, netPrice: Cents, config: EngineConfig): TechnicalQuote {
  const context = contextOf(state, config);
  if (context === null) throw new Error("Devis technique hors du nettoyage");
  const { deep } = context;
  const onSiteHours = siteHours(state, site, deep);
  const travel = expectedTravel(state, site, onSiteHours, deep);
  const costs = siteCosts(state, site, { onSiteHours, travel, travelHours: travel.hours, kilometres: travel.kilometres, share: 1 }, config);
  const totalCost = costs.wageCost + costs.travelWageCost + costs.premiumCost + costs.suppliesCost + costs.vehicleCost;
  const visits = site.visitsPerWeek === 0 ? 1 : visitsPerMonth(site);
  const margin = netPrice - totalCost;
  return {
    ...costs,
    squareMetresPerHour: (site.surface * visits) / onSiteHours,
    onSiteHours,
    travel,
    totalCost,
    margin,
    marginRate: netPrice > 0 ? margin / netPrice : 0,
    hourlyMargin: Math.round(margin / (onSiteHours + travel.hours)),
  };
}

/** Prix habituel des consommables et du linge inclus, marge comprise. */
export function suppliesPrice(state: GameState, site: CleaningSite, deep: CleaningConfig): Cents {
  const { supplies, laundry } = deep.settings;
  const hygiene = hygieneUnits(site, deep) * toCents(supplies.hygieneUnitCost);
  const linen = linenUnits(site, deep) * laundry.linenUnitKg * toCents(laundry.externalCostPerKg);
  return Math.round((hygiene + linen) * (1 + supplies.resaleMargin) * state.wageIndexFactor);
}

/** Prix que le marché accepte pour ce chantier. */
export const siteMarketPrice = (state: GameState, site: CleaningSite, deep: CleaningConfig): Cents =>
  roundPrice((site.labourPrice ?? 0) + suppliesPrice(state, site, deep));

/** Met à jour un devis d'après sa fiche technique ; prix et budget du client gardent leur proportion. */
function refreshQuote(state: GameState, quote: Quote, site: CleaningSite, deep: CleaningConfig, config: EngineConfig): GameState {
  const marketPrice = siteMarketPrice(state, site, deep);
  const ratio = quote.marketPrice > 0 ? marketPrice / quote.marketPrice : 1;
  return replaceQuote(state, {
    ...quote,
    marketPrice,
    netPrice: roundPrice(quote.netPrice * ratio),
    customerCounterOffer: quote.customerCounterOffer === null ? null : roundPrice(quote.customerCounterOffer * ratio),
    labourHours: siteHours(state, site, deep),
    estimatedCost: technicalQuote(state, site, marketPrice, config).totalCost,
  });
}

/** Complète une nouvelle demande du marché : locaux, zone, créneau, prix et coût technique. */
export function describeOpportunity(state: GameState, quote: Quote, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const service = context && deepServiceOf(context.deep, quote.serviceTemplateId);
  if (context === null || !service) return state;
  const { cleaning, deep } = context;
  const dice = createDice(cleaning.rngState);
  const draft = drawSite(dice, { quoteId: quote.id, service, standardHours: quote.labourHours, labourPrice: 0 }, deep);
  const uplift = deep.slots.find(({ id }) => id === draft.slot)?.priceUplift ?? 0;
  const site = { ...draft, labourPrice: applyRate(quote.marketPrice, (1 + deep.settings.marketUplift) * (1 + uplift)) };
  const name = dice.pick(service.customerNames);
  const renamed: GameState =
    name === undefined
      ? state
      : { ...state, customers: state.customers.map((customer) => (customer.id === quote.customerId ? { ...customer, name } : customer)) };
  const described = updateCleaning(renamed, { rngState: dice.state(), sites: { ...cleaning.sites, [quote.id]: site } });
  return refreshQuote(described, quote, site, deep, config);
}

/** Action du joueur : rythme et consommables d'un devis encore ouvert. */
export function configureQuote(
  state: GameState,
  quoteId: string,
  changes: Partial<Pick<CleaningSite, "pace" | "includesHygiene">>,
  config: EngineConfig,
): GameState {
  const context = contextOf(state, config);
  const quote = state.quotes.find(({ id }) => id === quoteId);
  const site = context?.cleaning.sites[quoteId];
  const service = site && context && deepServiceOf(context.deep, site.serviceId);
  if (context === null || quote?.status !== "draft" || site === undefined || !service || site.labourPrice === null) return state;
  const next = { ...site, ...changes, includesHygiene: (changes.includesHygiene ?? site.includesHygiene) && canIncludeHygiene(service) };
  return refreshQuote(updateSite(state, quoteId, () => next), quote, next, context.deep, config);
}

/** Prestations proposées au marché libre : ni marché public, ni client trop exigeant pour la réputation actuelle. */
export function isOfferedByMarket(state: GameState, serviceId: string, config: EngineConfig): boolean {
  const context = contextOf(state, config);
  const service = context && deepServiceOf(context.deep, serviceId);
  return !service || (!service.isTenderOnly && state.company.reputation >= service.minimumReputation);
}

interface FamilyAccess {
  readonly serviceId: string;
  readonly label: string;
  readonly missingAssetLabels: readonly string[];
  readonly missingReputation: number;
  readonly missingCertificationIds: readonly string[];
  readonly isTenderOnly: boolean;
}

/** Ce qui manque pour chaque prestation d'une famille. */
export function familyAccess(state: GameState, familyId: string, held: ReadonlySet<string>, config: EngineConfig): readonly FamilyAccess[] {
  const context = contextOf(state, config);
  if (context === null) return [];
  return context.deep.services
    .filter((service) => service.familyId === familyId)
    .flatMap((service) => {
      const template = serviceOf(service.serviceId, config);
      if (template === undefined) return [];
      return [{
        serviceId: service.serviceId,
        label: template.label,
        missingAssetLabels: missingAssets(state, template, config).map(({ label }) => label),
        missingReputation: Math.max(0, Math.ceil(service.minimumReputation - state.company.reputation)),
        missingCertificationIds: service.certificationIds.filter((id) => !held.has(id)),
        isTenderOnly: service.isTenderOnly,
      }];
    });
}
