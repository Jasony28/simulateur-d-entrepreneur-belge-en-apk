/** Marché, devis, prestations et facturation. */
import type {
  Asset,
  Cents,
  ClientContract,
  Customer,
  CustomerKind,
  GameState,
  Invoice,
  IsoDate,
  JobQuantities,
  LawConfig,
  Quote,
  Rate,
  ServiceTemplate,
  VatTreatment,
} from "../types/game";
import { advertisingDemand } from "./advertising";
import { acquireAsset, missingAssets } from "./assets";
import { startCleaning } from "./cleaning";
import { recordDay, recordRevenue, reworkToday } from "./cleaning/audit";
import { describeOpportunity, isOfferedByMarket } from "./cleaning/quote";
import { offerTakeover, releaseStaff } from "./cleaning/takeover";
import { releaseDeposit } from "./cleaning/tenders";
import { fieldCapacity, ownerFieldHours } from "./cleaning/workforce";
import { fullTimeMonthlyGross, socialContributions } from "./belgianPayroll";
import { determineVatTreatment, vatOn } from "./belgianTax";
import {
  addDays,
  businessDaysIn,
  daysBetween,
  isBusinessDay,
  monthEndOf,
  monthOf,
  nextBusinessDay,
  yearMonthOf,
  yearOf,
} from "./calendar";
import { raiseTemplateEvent } from "./eventTemplates";
import { acquisitionCostOf, directCosts, fuelAdjustment, mechanicOf, missingPermits } from "./mechanics";
import { applyRate, sumCents, toCents } from "./money";
import { countMission } from "./career";
import { boostFactor, isOwnerOff } from "./life";
import { errorFactor, personalProductivity, teamDemand } from "./team";
import { contractLostSeverity } from "./pacing";
import { projectHoursToday, workRank, worksOutdoors } from "./projects";
import { createDice, type Dice } from "./random";
import { isAtWork, marketGross, wageCategoryOf } from "./staffing";
import {
  addAccruals,
  addLiability,
  buyOnCredit,
  changeReputation,
  raiseEvent,
  recordExpense,
  revenueWhere,
  type EngineConfig,
} from "./state";
import { subcontractOf } from "./subcontracting";
import { isWeatherStopped } from "./weather";

const BUSINESS_DAYS_PER_MONTH = 21;
const BUSINESS_DAYS_PER_WEEK = 5;
const WEEKS_PER_MONTH = 52 / 12;

// Réglages d'équilibrage de la qualité de service.
const FULL_SERVICE_RATIO = 0.97;
const STARTING_QUALITY = 70;
const MINIMUM_QUALITY = 40;
const LATE_DAYS_BEFORE_CANCELLATION = 30;

export const serviceOf = (templateId: string, { sector }: EngineConfig): ServiceTemplate | undefined =>
  sector.services.find(({ id }) => id === templateId);

const isOpenOpportunity = ({ status }: Quote): boolean => status === "draft" || status === "sent" || status === "negotiating";

export const openOpportunities = (state: GameState): readonly Quote[] => state.quotes.filter(isOpenOpportunity);

const isOngoing = ({ status }: ClientContract): boolean => status === "planned" || status === "active";

export const ongoingContracts = (state: GameState): readonly ClientContract[] => state.contracts.filter(isOngoing);

// ---------------------------------------------------------------------------
// Opportunités
// ---------------------------------------------------------------------------

/** Dote la nouvelle entreprise : matériel de base, découvert autorisé et premières demandes. */
export function openForBusiness(state: GameState, config: EngineConfig): GameState {
  const { market } = config.sector;
  const equipped = market.startingAssets.reduce(
    (current, { templateId, financing }) => acquireAsset(current, templateId, financing, config),
    {
      ...state,
      company: { ...state.company, ownerMonthlyDraw: toCents(market.startingOwnerDraw) },
      finances: { ...state.finances, overdraftLimit: toCents(market.startingOverdraftLimit) },
    },
  );
  const fuelPrice = mechanicOf(config.sector, "fuel_clause")?.startingFuelPrice ?? null;
  let next: GameState = startCleaning({ ...equipped, operations: { ...equipped.operations, fuelPrice } }, config);
  for (let index = 0; index < market.startingOpportunities; index += 1) next = addOpportunity(next, config, true);
  return next;
}

/** Les jours ouvrables, de nouvelles demandes arrivent selon la saison et la réputation. */
export function generateOpportunities(state: GameState, config: EngineConfig): GameState {
  const { market, seasonality } = config.sector;
  const { currentDate } = state;
  const expired: GameState = {
    ...state,
    quotes: state.quotes.map((quote) =>
      isOpenOpportunity(quote) && quote.validUntil < currentDate ? { ...quote, status: "expired" } : quote,
    ),
  };
  if (!isBusinessDay(currentDate, config.law)) return expired;
  if (openOpportunities(expired).length >= market.maxOpenOpportunities) return expired;

  const dice = createDice(state.rngState);
  const season = seasonality[monthOf(currentDate) - 1] ?? 1;
  const reputationFactor = 0.5 + state.company.reputation / 100;
  const attraction = boostFactor(state, "demand") * teamDemand(state) * advertisingDemand(state);
  const probability = (market.opportunitiesPerMonth * season * reputationFactor * attraction) / BUSINESS_DAYS_PER_MONTH;
  const hasNewRequest = dice.roll() < probability;
  const rolled = { ...expired, rngState: dice.state() };
  return hasNewRequest ? addOpportunity(rolled, config, false) : rolled;
}

/** Vrai si l'entreprise a le matériel et les autorisations exigés. */
export const isFeasible = (state: GameState, service: ServiceTemplate, config: EngineConfig): boolean =>
  missingAssets(state, service, config).length === 0 && missingPermits(state, service, config).length === 0;

/** Une jeune entreprise reçoit d'abord des demandes à sa portée. */
const isTrusted = (state: GameState, service: ServiceTemplate, config: EngineConfig): boolean =>
  daysBetween(state.company.foundedOn, state.currentDate) >= service.availableAfterDays || isFeasible(state, service, config);

const QUALIFIED_RELIABILITY = 0.9;
const NEW_DWELLING_AGE = { min: 1, max: 9 };
const OLD_DWELLING_EXTRA_AGE = { min: 0, max: 60 };

/** Âge du logement à rénover ; null hors rénovation chez un particulier. */
function drawDwellingAge(dice: Dice, kind: CustomerKind, { law, sector }: EngineConfig): number | null {
  const rule = mechanicOf(sector, "renovation_vat");
  if (rule === undefined || kind !== "private") return null;
  return dice.roll() < rule.oldDwellingShare
    ? law.vat.renovationMinDwellingAgeYears.value + dice.integer(OLD_DWELLING_EXTRA_AGE)
    : dice.integer(NEW_DWELLING_AGE);
}

function drawCountry(dice: Dice, kind: CustomerKind, service: ServiceTemplate, { law, sector }: EngineConfig): string {
  const rule = mechanicOf(sector, "eu_vat");
  const canBeForeign = (kind === "business" || kind === "private") && !service.isImmovableWork;
  if (rule === undefined || !canBeForeign || dice.roll() >= rule.foreignShare) return law.meta.country;
  return dice.pick(rule.countryCodes) ?? law.meta.country;
}

/** Régime de TVA que la loi impose pour cette vente, quel que soit le choix du joueur. */
export function legalVatTreatment(
  state: GameState,
  customer: Customer,
  service: ServiceTemplate,
  dwellingAgeYears: number | null,
  { law, sector }: EngineConfig,
): VatTreatment {
  const foreignConsumerIds = new Set(
    state.customers
      .filter(({ kind, countryCode }) => kind === "private" && countryCode !== law.meta.country)
      .map(({ id }) => id),
  );
  const year = yearOf(state.currentDate);
  return determineVatTreatment(
    {
      vatRegime: state.company.vatRegime,
      customerKind: customer.kind,
      isCustomerVatRegistered: customer.isVatRegistered,
      customerCountryCode: customer.countryCode,
      isImmovableWork: service.isImmovableWork,
      isRenovationWork: mechanicOf(sector, "renovation_vat") !== undefined,
      dwellingAgeYears,
      annualEuConsumerSales: revenueWhere(
        state,
        ({ customerId, issuedOn }) => foreignConsumerIds.has(customerId) && yearOf(issuedOn) === year,
      ),
    },
    law,
  );
}

/** `known` : un ancien client qui redemande un prix ; sinon un nouveau client est tiré au sort. */
function addOpportunity(state: GameState, config: EngineConfig, onlyFeasible: boolean, known?: Customer): GameState {
  const { sector, law } = config;
  const { market } = sector;
  const dice = createDice(state.rngState);
  const offered = sector.services.filter(({ id, customerKinds }) => isOfferedByMarket(state, id, config) && (known === undefined || customerKinds.includes(known.kind)));
  const service = dice.pick(
    onlyFeasible
      ? offered.filter((candidate) => isFeasible(state, candidate, config))
      : offered.filter((candidate) => isTrusted(state, candidate, config)),
  );
  const kind = known?.kind ?? (service && dice.pick(service.customerKinds));
  if (service === undefined || kind === undefined) return state;

  const size = dice.roll();
  const scale = ({ min, max }: { readonly min: number; readonly max: number }): number => min + (max - min) * size;
  const marketPrice = roundPrice(toCents(scale(service.marketPrice)) * state.wageIndexFactor);
  const labourHours = Math.round(scale(service.labourHours));
  const customer: Customer = known ?? {
    id: `customer-${state.nextId}`,
    name: dice.pick(market.customerNames[kind]) ?? service.label,
    kind,
    isVatRegistered: kind === "business",
    countryCode: drawCountry(dice, kind, service, config),
    paymentReliability: dice.roll(),
  };
  const dwellingAgeYears = drawDwellingAge(dice, kind, config);
  const quantities: JobQuantities = {
    kilometres: service.kilometres === null ? 0 : Math.round(scale(service.kilometres)),
    wasteTonnes: service.wasteTonnes === null ? 0 : Math.round(scale(service.wasteTonnes) * 10) / 10,
  };
  const isLongTerm = dice.roll() < market.longPaymentTermShare;
  const requestedTermDays =
    kind === "private"
      ? market.privatePaymentTermDays
      : (isLongTerm ? law.invoicing.maxPaymentTermDays : law.invoicing.defaultPaymentTermDays).value;
  const quote: Quote = {
    id: `quote-${state.nextId + 1}`,
    customerId: customer.id,
    serviceTemplateId: service.id,
    status: "draft",
    createdOn: state.currentDate,
    validUntil: addDays(state.currentDate, market.opportunityValidityDays),
    netPrice: marketPrice,
    marketPrice,
    labourHours,
    estimatedCost: estimatedCost(state, service, labourHours, marketPrice, quantities, config),
    quantities,
    dwellingAgeYears,
    decisionOn: null,
    acceptance: null,
    vatTreatment: legalVatTreatment(state, customer, service, dwellingAgeYears, config),
    paymentTermDays: requestedTermDays,
    requestedTermDays,
    hasIndexation: service.billing === "monthly_recurring",
    counterTermDays: null,
    depositRate: 0,
    negotiationRound: 0,
    customerCounterOffer: roundPrice(marketPrice * dice.between(market.customerBudget)),
  };
  const added: GameState = {
    ...state,
    rngState: dice.state(),
    nextId: state.nextId + 2,
    customers: [...state.customers.filter(({ id }) => id !== customer.id), customer],
    quotes: [...state.quotes, quote],
  };
  return describeOpportunity(added, quote, config);
}

/** Demande réalisable d'un ancien client, au prix du marché. */
export function addOpportunityFrom(state: GameState, customer: Customer, config: EngineConfig): GameState {
  const added = addOpportunity(state, config, true, customer);
  const quote = added === state ? undefined : added.quotes.at(-1);
  if (quote === undefined) return state;
  // Une description de chantier peut rebaptiser le client : celui-ci garde son nom.
  return {
    ...replaceQuote(added, { ...quote, customerCounterOffer: quote.marketPrice }),
    customers: added.customers.map((existing) => (existing.id === customer.id ? customer : existing)),
  };
}

/** Demande sérieuse : réalisable, au prix du marché, d'un client fiable. */
export function addQualifiedOpportunity(state: GameState, config: EngineConfig): GameState {
  const added = addOpportunity(state, config, true);
  const quote = added === state ? undefined : added.quotes.at(-1);
  if (quote === undefined) return state;
  return {
    ...replaceQuote(added, { ...quote, customerCounterOffer: quote.marketPrice }),
    customers: added.customers.map((customer) =>
      customer.id === quote.customerId ? { ...customer, paymentReliability: QUALIFIED_RELIABILITY } : customer,
    ),
  };
}

/** Travail en plus pour un client existant, facturé avec le régime de TVA de son contrat. */
export function invoiceExtraWork(state: GameState, contractId: string, net: Cents, config: EngineConfig): GameState {
  const contract = state.contracts.find(({ id }) => id === contractId);
  return contract === undefined ? state : emitInvoice(state, contract, net, contract.paymentTermDays, config);
}

/** Retire une part du prix d'un contrat, sans descendre sous l'acompte déjà facturé. Renvoie aussi le montant retiré. */
export function cutContractPrice(state: GameState, contractId: string, share: Rate): { readonly state: GameState; readonly cut: Cents } {
  const contract = state.contracts.find(({ id }) => id === contractId);
  if (contract === undefined) return { state, cut: 0 };
  const cut = Math.max(0, Math.min(applyRate(contract.netPrice, share), contract.netPrice - contract.depositInvoiced));
  return { state: replaceContract(state, { ...contract, netPrice: contract.netPrice - cut }), cut };
}

/** Arrondi à 5 euros. */
export const roundPrice = (amount: number): Cents => Math.round(amount / 500) * 500;

/** Coût de revient si le travail est fait par un salarié de base, sans réduction ONSS, coûts directs compris. */
export function estimatedCost(
  state: GameState,
  service: ServiceTemplate,
  labourHours: number,
  price: Cents,
  quantities: JobQuantities,
  config: EngineConfig,
): Cents {
  const { law, sector } = config;
  const { jointCommittee, market } = sector;
  const category = jointCommittee.wageCategories[0];
  if (category === undefined) return 0;
  const monthly = fullTimeMonthlyGross(
    { workerStatus: jointCommittee.workerStatus, grossRate: marketGross(category, jointCommittee) * state.wageIndexFactor },
    jointCommittee,
  );
  const contributions = socialContributions(
    monthly,
    jointCommittee.workerStatus,
    jointCommittee.extraEmployerContributionRate,
    0,
    law,
  );
  const productiveHours = jointCommittee.weeklyHours * WEEKS_PER_MONTH * market.productiveShare;
  const hourlyCost = (monthly + contributions.employer + contributions.annualHolidayContribution) / productiveHours;
  const direct = sumCents(directCosts(state, service, price, quantities, 1, config).map(({ net }) => net));
  // Pour un contrat récurrent, l'acquisition se paie une fois : elle n'entre pas dans le coût mensuel.
  const acquisition = service.billing === "monthly_recurring" ? 0 : acquisitionCostOf(service, price, config);
  return Math.round(hourlyCost * labourHours) + direct + acquisition;
}

// ---------------------------------------------------------------------------
// Signature
// ---------------------------------------------------------------------------

/** La clause carburant ne vise que les clients professionnels et les missions avec des kilomètres. */
export const canFollowFuel = (state: GameState, quote: Quote, { sector }: EngineConfig): boolean =>
  mechanicOf(sector, "fuel_clause") !== undefined &&
  quote.quantities.kilometres > 0 &&
  state.customers.find(({ id }) => id === quote.customerId)?.kind === "business";

export const replaceQuote = (state: GameState, quote: Quote): GameState => ({
  ...state,
  quotes: state.quotes.map((existing) => (existing.id === quote.id ? quote : existing)),
});

export const customerName = (state: GameState, customerId: string): string =>
  state.customers.find(({ id }) => id === customerId)?.name ?? "Client";

export function winContract(state: GameState, quote: Quote, config: EngineConfig): GameState {
  const service = serviceOf(quote.serviceTemplateId, config);
  if (service === undefined) return state;
  const { market } = config.sector;
  const dice = createDice(state.rngState);
  const startsOn = nextBusinessDay(addDays(state.currentDate, dice.integer(market.startDelayDays)), config.law);
  const isRecurring = service.billing === "monthly_recurring";
  const contract: ClientContract = {
    id: `contract-${state.nextId}`,
    quoteId: quote.id,
    customerId: quote.customerId,
    serviceTemplateId: service.id,
    status: "planned",
    billing: service.billing,
    startsOn,
    endsOn: service.durationDays === null ? null : addDays(startsOn, service.durationDays),
    netPrice: quote.netPrice,
    vatTreatment: quote.vatTreatment,
    paymentTermDays: quote.paymentTermDays,
    assignedEmployeeIds: [],
    assignedAssetIds: [],
    requiredHours: quote.labourHours,
    completedHours: 0,
    quality: STARTING_QUALITY,
    nextInvoiceOn: isRecurring ? monthEndOf(startsOn) : null,
    quantities: quote.quantities,
    dwellingAgeYears: quote.dwellingAgeYears,
    depositInvoiced: isRecurring ? 0 : applyRate(quote.netPrice, quote.depositRate),
    hasIndexation: quote.hasIndexation,
    fuelPriceAtSignature: quote.hasIndexation && canFollowFuel(state, quote, config) ? state.operations.fuelPrice : null,
    priceRatio: quote.marketPrice > 0 ? quote.netPrice / quote.marketPrice : 1,
    reworkHours: null,
  };
  const transfer = mechanicOf(config.sector, "staff_transfer");
  const hasTransfer =
    transfer !== undefined &&
    isRecurring &&
    quote.labourHours >= transfer.minimumMonthlyHours &&
    dice.roll() < transfer.probabilityOnContractWin;

  const won = raiseEvent(
    {
      ...replaceQuote(state, { ...quote, status: "accepted" }),
      rngState: dice.state(),
      nextId: state.nextId + 1,
      contracts: [...state.contracts, contract],
    },
    {
      kind: "quote_signed",
      severity: "info",
      title: "Devis signé",
      body: `${customerName(state, quote.customerId)} : ${service.label}.${
        quote.netPrice < quote.estimatedCost ? " Attention : ce prix est sous votre coût estimé." : ""
      }`,
      amount: quote.netPrice,
      relatedEntityId: contract.id,
      voicemailTriggerId: "client_quote_signed",
    },
  );
  const depositTerm = mechanicOf(config.sector, "site_deposit")?.termDays ?? 0;
  const prospected = buyOnCredit(
    won,
    {
      label: "Prospection et avant-vente",
      net: acquisitionCostOf(service, quote.netPrice, config),
      hasVat: true,
      dueOn: addDays(state.currentDate, config.law.invoicing.defaultPaymentTermDays.value),
    },
    config.law,
  );
  const signed = emitInvoice(prospected, contract, contract.depositInvoiced, depositTerm, config);
  if (!hasTransfer) return signed;
  if (signed.cleaning !== null) return offerTakeover(signed, contract, config);
  return raiseTemplateEvent(signed, transfer.eventTemplateId, contract.id, customerName(state, quote.customerId), config);
}

// ---------------------------------------------------------------------------
// Prestations
// ---------------------------------------------------------------------------

const teamBonus = (state: GameState, config: EngineConfig, date: IsoDate): number =>
  Math.max(
    0,
    ...state.employees
      .filter((employee) => isAtWork(employee, date))
      .map((employee) => wageCategoryOf(employee, config)?.teamBonus ?? 0),
  );

const isInService = ({ unavailableUntil }: Asset, date: IsoDate): boolean =>
  unavailableUntil === null || unavailableUntil < date;

/** Part des véhicules d'un type qui roulent aujourd'hui ; 1 sans véhicule de ce type. */
function availableShare(state: GameState, templateId: string | undefined): number {
  const units = state.assets.filter((asset) => asset.templateId === templateId);
  return units.length === 0 ? 1 : units.filter((asset) => isInService(asset, state.currentDate)).length / units.length;
}

/** Heures que l'équipe présente et le dirigeant peuvent prester ce jour ouvrable. */
export function dailyCapacityHours(state: GameState, date: IsoDate, config: EngineConfig): number {
  const { jointCommittee, market } = config.sector;
  const bonus = 1 + teamBonus(state, config, date);
  const staffHours = state.employees
    .filter((employee) => isAtWork(employee, date))
    .map(
      (employee) =>
        (jointCommittee.weeklyHours / BUSINESS_DAYS_PER_WEEK) *
        employee.workShare *
        market.productiveShare *
        (wageCategoryOf(employee, config)?.productivity ?? 1) *
        personalProductivity(employee) *
        bonus,
    );
  const pace = boostFactor(state, "productivity");
  const ownerHours = ownerFieldHours(state, market.ownerDailyHours, config);
  const everyone = [isOwnerOff(state, date) ? 0 : ownerHours, ...staffHours].map((hours) => hours * pace);
  const driving = mechanicOf(config.sector, "driving_time");
  if (driving === undefined) return fieldCapacity(state, date, sumHours(everyone), config);

  // Un véhicule par chauffeur : sans véhicule libre, le chauffeur ne produit rien.
  const vehicles = state.assets.filter((asset) => asset.kind === "vehicle" && isInService(asset, date)).length;
  const drivers = everyone.sort((a, b) => b - a).slice(0, vehicles);
  return sumHours(drivers) * (state.operations.policies.exceedDrivingTime ? 1 + driving.overtimeShare : 1);
}

const sumHours = (hours: readonly number[]): number => hours.reduce((total, value) => total + value, 0);

export interface Workload {
  readonly weeklyCapacityHours: number;
  readonly weeklyCommittedHours: number;
  /** Heures par semaine des contrats récurrents pendant leur mois le plus chargé. */
  readonly peakWeeklyHours: number;
  /** Heures par semaine pour chaque type de véhicule ; vide si le secteur ne lie pas chauffeur et véhicule. */
  readonly fleet: readonly FleetLoad[];
}

export interface FleetLoad {
  readonly assetTemplateId: string;
  readonly label: string;
  readonly count: number;
  readonly weeklyCapacityHours: number;
  readonly weeklyCommittedHours: number;
}

/** Charge hebdomadaire des contrats en cours face aux heures disponibles aujourd'hui. */
export function workload(state: GameState, config: EngineConfig): Workload {
  const own = ongoingContracts(state).filter(({ id }) => subcontractOf(state, id) === undefined);
  const weeklyHours = (contract: ClientContract): number => {
    if (contract.billing === "monthly_recurring") {
      return (contract.requiredHours * activityIn(contract, monthOf(state.currentDate), config)) / WEEKS_PER_MONTH;
    }
    const weeksLeft = Math.max(1, daysBetween(state.currentDate, contract.endsOn ?? state.currentDate) / 7);
    return hoursLeft(contract) / weeksLeft;
  };
  const recurring = own.filter(({ billing }) => billing === "monthly_recurring");
  const hoursInMonth = (month: number): number =>
    sumHours(recurring.map((contract) => contract.requiredHours * activityIn(contract, month, config)));
  const fleet = [...dailyFleetHours(state, config)].map(([assetTemplateId, dailyHours]): FleetLoad => ({
    assetTemplateId,
    label: config.sector.assets.find(({ id }) => id === assetTemplateId)?.label ?? "",
    count: state.assets.filter(({ templateId }) => templateId === assetTemplateId).length,
    weeklyCapacityHours: dailyHours * BUSINESS_DAYS_PER_WEEK,
    weeklyCommittedHours: sumHours(
      own.filter((contract) => vehicleFor(contract, config) === assetTemplateId).map(weeklyHours),
    ),
  }));
  return {
    fleet,
    peakWeeklyHours: Math.max(...Array.from({ length: 12 }, (_, index) => hoursInMonth(index + 1))) / WEEKS_PER_MONTH,
    weeklyCapacityHours: dailyCapacityHours(state, state.currentDate, config) * BUSINESS_DAYS_PER_WEEK,
    weeklyCommittedHours: sumHours(own.map(weeklyHours)),
  };
}

/** Heures par semaine qu'une demande ajouterait à la charge si elle était signée aujourd'hui. */
export function weeklyHoursIfSigned(
  state: GameState,
  { serviceTemplateId, labourHours }: Pick<Quote, "serviceTemplateId" | "labourHours">,
  config: EngineConfig,
): number {
  const service = serviceOf(serviceTemplateId, config);
  if (service === undefined) return 0;
  if (service.billing === "monthly_recurring") {
    return (labourHours * (service.monthlyActivity?.[monthOf(state.currentDate) - 1] ?? 1)) / WEEKS_PER_MONTH;
  }
  // Le début exact se tire à la signature : on compte le délai moyen.
  const { min, max } = config.sector.market.startDelayDays;
  return labourHours / Math.max(1, ((min + max) / 2 + (service.durationDays ?? 0)) / 7);
}

/** Coefficient saisonnier d'un contrat récurrent : presque rien à tondre en janvier. */
export const activityIn = (contract: ClientContract, month: number, config: EngineConfig): number =>
  serviceOf(contract.serviceTemplateId, config)?.monthlyActivity?.[month - 1] ?? 1;

const vehicleFor = (contract: ClientContract, config: EngineConfig): string | undefined =>
  serviceOf(contract.serviceTemplateId, config)?.requiredAssetTemplateIds.find((required) =>
    config.sector.assets.some(({ id, kind }) => id === required && kind === "vehicle"),
  );

/** Heures par jour que chaque type de véhicule peut rouler, avec un seul chauffeur par véhicule. */
function dailyFleetHours(state: GameState, { sector }: EngineConfig): Map<string, number> {
  const driving = mechanicOf(sector, "driving_time");
  const fleet = new Map<string, number>();
  if (driving === undefined) return fleet;
  const factor = state.operations.policies.exceedDrivingTime ? 1 + driving.overtimeShare : 1;
  const dailyHours =
    (sector.jointCommittee.weeklyHours / BUSINESS_DAYS_PER_WEEK) * sector.market.productiveShare * factor;
  for (const asset of state.assets) {
    const { kind, templateId } = asset;
    if (kind === "vehicle" && isInService(asset, state.currentDate)) fleet.set(templateId, (fleet.get(templateId) ?? 0) + dailyHours);
  }
  return fleet;
}

/** Heures à prester ce mois-ci, selon la saison et au prorata d'un début en cours de mois. */
export function monthlyTargetHours(contract: ClientContract, date: IsoDate, config: EngineConfig): number {
  const { law } = config;
  const monthStart = `${yearMonthOf(date)}-01`;
  const fullMonth = contract.requiredHours * activityIn(contract, monthOf(date), config);
  if (contract.startsOn <= monthStart) return fullMonth;
  const monthEnd = monthEndOf(date);
  return (
    (fullMonth * businessDaysIn(contract.startsOn, monthEnd, law)) /
    businessDaysIn(monthStart, monthEnd, law)
  );
}

/** Heures d'une mission encore à prester, reprises comprises. */
const hoursLeft = ({ requiredHours, reworkHours, completedHours }: ClientContract): number =>
  requiredHours + (reworkHours ?? 0) - completedHours;

/** Heures à faire aujourd'hui : un retard est réparti sur les jours ouvrables restants. */
function hoursNeededToday(contract: ClientContract, date: IsoDate, config: EngineConfig): number {
  if (contract.billing !== "monthly_recurring") return hoursLeft(contract);
  const remaining = monthlyTargetHours(contract, date, config) - contract.completedHours;
  return Math.max(0, remaining / businessDaysIn(date, monthEndOf(date), config.law));
}

/** Les jours ouvrables, répartit les heures : contrats récurrents d'abord, puis missions par échéance. */
export function performContractWork(state: GameState, config: EngineConfig): GameState {
  const { currentDate } = state;
  if (!isBusinessDay(currentDate, config.law)) return state;

  const available = dailyCapacityHours(state, currentDate, config);
  const rework = reworkToday(state, available);
  let capacity = available - rework;
  // Les intempéries limitent le travail extérieur ; l'intérieur continue avec l'équipe présente.
  let outdoorCapacity = isWeatherStopped(state) ? capacity * (1 - config.sector.weatherSensitivity) : capacity;
  const fleetHours = dailyFleetHours(state, config);
  const fullCapacity = capacity;
  const defects = mechanicOf(config.sector, "rework");
  const hoursByContract = new Map<string, number>();
  const dice = createDice(state.rngState);
  const defective: ClientContract[] = [];
  const worked = new Map<string, ClientContract>();
  const running = state.contracts
    .filter((contract) => isOngoing(contract) && contract.startsOn <= currentDate)
    .sort((a, b) => workRank(state, a).localeCompare(workRank(state, b)));
  for (const contract of running) {
    const isOutdoor = worksOutdoors(state, contract, config);
    const vehicle = vehicleFor(contract, config);
    const vehicleHours = vehicle === undefined ? undefined : fleetHours.get(vehicle);
    const isSubcontracted = subcontractOf(state, contract.id) !== undefined;
    const hours = isSubcontracted
      ? 0
      : Math.min(
          isOutdoor ? Math.min(capacity, outdoorCapacity) : capacity,
          // Un véhicule en panne bloque sa part du travail qui en dépend.
          vehicleHours ?? fullCapacity * availableShare(state, vehicle),
          contract.billing === "milestones"
            ? projectHoursToday(state, contract, hoursLeft(contract), config)
            : hoursNeededToday(contract, currentDate, config),
        );
    capacity -= hours;
    hoursByContract.set(contract.id, hours);
    if (vehicle !== undefined && vehicleHours !== undefined) fleetHours.set(vehicle, vehicleHours - hours);
    if (isOutdoor) outdoorCapacity -= hours;
    const completedHours = contract.completedHours + hours;
    const progressed: ClientContract = { ...contract, status: "active", completedHours };
    const isDelivered = contract.billing !== "monthly_recurring" && hoursLeft(progressed) <= 0.001;
    // À la première livraison, des défauts peuvent imposer des heures non facturées.
    const isFirstDelivery = isDelivered && contract.reworkHours === null && defects !== undefined;
    const reworkHours =
      isFirstDelivery && dice.roll() < defects.probability * errorFactor(state)
        ? Math.ceil(contract.requiredHours * dice.between(defects.hoursShare))
        : (contract.reworkHours ?? (isDelivered ? 0 : null));
    const isFinished = isDelivered && reworkHours === (contract.reworkHours ?? 0);
    if (isDelivered && !isFinished) defective.push(contract);
    worked.set(contract.id, {
      ...progressed,
      reworkHours,
      nextInvoiceOn: isFinished ? currentDate : contract.nextInvoiceOn,
    });
  }
  const progressed: GameState = {
    ...state,
    rngState: dice.state(),
    contracts: state.contracts.map((contract) => worked.get(contract.id) ?? contract),
  };
  const recorded = recordDay(progressed, hoursByContract, rework, config);
  return defective.reduce((current, contract) => reportDefect(current, contract, config), recorded);
}

/** Défauts à la livraison : fournitures à racheter et heures à votre charge. */
function reportDefect(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const rework = mechanicOf(config.sector, "rework");
  const hours = state.contracts.find(({ id }) => id === contract.id)?.reworkHours ?? 0;
  if (rework === undefined) return state;
  const materialShare = serviceOf(contract.serviceTemplateId, config)?.materialShare ?? 0;
  const net = applyRate(contract.netPrice, (materialShare * hours) / contract.requiredHours);
  const bought = buyOnCredit(
    state,
    { label: "Fournitures de reprise", net, hasVat: true, dueOn: state.currentDate },
    config.law,
  );
  return raiseEvent(bought, {
    kind: "sector_specific",
    severity: "warning",
    title: rework.title,
    body: `${customerName(state, contract.customerId)} : ${rework.body} ${hours} heures à prester sans les facturer.`,
    relatedEntityId: contract.id,
  });
}

// ---------------------------------------------------------------------------
// Facturation
// ---------------------------------------------------------------------------

/** Facture les missions terminées et, en fin de mois, les heures prestées des contrats récurrents. */
export function issueInvoices(state: GameState, config: EngineConfig): GameState {
  const { currentDate } = state;
  // Un grand chantier facture ses étapes dans projects.ts.
  return state.contracts.filter((contract) => isOngoing(contract) && contract.billing !== "milestones").reduce((current, contract) => {
    if (contract.nextInvoiceOn !== null && contract.nextInvoiceOn <= currentDate) {
      const invoiced = invoiceContract(current, contract, config);
      return contract.billing === "monthly_recurring"
        ? reviewMonth(invoiced, contract, config)
        : closeMission(invoiced, contract);
    }
    const isAbandoned =
      contract.endsOn !== null && daysBetween(contract.endsOn, currentDate) > LATE_DAYS_BEFORE_CANCELLATION;
    return isAbandoned ? loseContract(current, contract, "La mission a pris trop de retard.", config) : current;
  }, state);
}

/** Facture les heures prestées, puis achète fournitures, carburant et autres coûts directs. */
function invoiceContract(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const service = serviceOf(contract.serviceTemplateId, config);
  if (service === undefined) return state;
  // Les heures non prestées ne sont pas facturées. Une haute saison peut dépasser le mois moyen.
  const billable =
    contract.billing === "monthly_recurring"
      ? monthlyTargetHours(contract, state.currentDate, config)
      : contract.requiredHours;
  const share = Math.min(billable, contract.completedHours) / contract.requiredHours;
  const adjustment = fuelAdjustment(state, contract.fuelPriceAtSignature, config);
  const workAmount = Math.round(contract.netPrice * share * adjustment);
  const invoiced = emitInvoice(
    state,
    contract,
    workAmount - contract.depositInvoiced,
    contract.paymentTermDays,
    config,
  );
  const dueOn = addDays(state.currentDate, config.law.invoicing.defaultPaymentTermDays.value);
  return directCosts(state, service, workAmount, contract.quantities, share, config).reduce(
    (current, cost) => buyOnCredit(current, { ...cost, dueOn }, config.law),
    recordRevenue(invoiced, contract, workAmount),
  );
}

function emitInvoice(
  state: GameState,
  contract: ClientContract,
  netAmount: Cents,
  paymentTermDays: number,
  config: EngineConfig,
): GameState {
  const { law, sector } = config;
  // Le soir du dernier jour, les comptes du mois sont clôturés : la facture part le lendemain.
  const isMonthClosed = state.monthlyMetrics.at(-1)?.month === yearMonthOf(state.currentDate);
  const issuedOn = isMonthClosed ? addDays(state.currentDate, 1) : state.currentDate;
  const service = serviceOf(contract.serviceTemplateId, config);
  const customer = state.customers.find(({ id }) => id === contract.customerId);
  if (service === undefined || customer === undefined || netAmount <= 0) return state;

  const legalTreatment = legalVatTreatment(state, customer, service, contract.dwellingAgeYears, config);
  // Hors choix du joueur, le régime suit la loi à chaque facture : passage au guichet OSS en cours d'année.
  const vatTreatment = mechanicOf(sector, "renovation_vat") === undefined ? legalTreatment : contract.vatTreatment;
  const vatAmount = vatOn(netAmount, vatTreatment, law);

  const dice = createDice(state.rngState);
  const dueOn = addDays(issuedOn, paymentTermDays);
  const unreliability = 1 - customer.paymentReliability;
  const isDefaulting = dice.roll() < unreliability * sector.market.worstDefaultRate;
  const isLate = dice.roll() < unreliability;
  const delay = isLate ? dice.integer({ min: 1, max: sector.market.maxPaymentDelayDays }) : 0;
  const year = yearOf(issuedOn);
  const sequence = state.invoices.filter((existing) => yearOf(existing.issuedOn) === year).length + 1;
  const invoice: Invoice = {
    id: `invoice-${state.nextId}`,
    number: `${year}-${String(sequence).padStart(3, "0")}`,
    customerId: customer.id,
    contractId: contract.id,
    status: "open",
    issuedOn,
    dueOn,
    netAmount,
    vatTreatment,
    vatAmount,
    expectedPaymentOn: isDefaulting ? null : addDays(dueOn, delay),
    paidOn: null,
    remindersSent: 0,
    lastReminderOn: null,
    adjustment: 0,
    sentViaPeppol: customer.isVatRegistered,
  };
  const issued = addAccruals(
    { ...state, rngState: dice.state(), nextId: state.nextId + 1, invoices: [...state.invoices, invoice] },
    { outputVat: vatAmount },
  );
  return correctVat(issued, invoice, vatOn(netAmount, legalTreatment, law) - vatAmount, law);
}

/** TVA insuffisante : l'entreprise paie la différence de sa poche, plus une amende. */
function correctVat(state: GameState, invoice: Invoice, shortfall: Cents, law: LawConfig): GameState {
  if (shortfall <= 0) return state;
  const fine = applyRate(shortfall, law.vat.underchargedVatPenaltyRate.value);
  const dueOn = addDays(state.currentDate, law.invoicing.defaultPaymentTermDays.value);
  const corrected = recordExpense(addAccruals(state, { outputVat: shortfall }), shortfall);
  return raiseEvent(addLiability(corrected, "fine", "Amende TVA", fine, dueOn), {
    kind: "vat_error",
    severity: "critical",
    title: "Mauvais taux de TVA",
    body: `Facture ${invoice.number} : ce client n'avait pas droit à ce régime. La TVA manquante est à votre charge, avec une amende.`,
    amount: shortfall + fine,
    relatedEntityId: invoice.id,
  });
}

export const replaceContract = (state: GameState, contract: ClientContract): GameState => ({
  ...state,
  contracts: state.contracts.map((existing) => (existing.id === contract.id ? contract : existing)),
});

function reviewMonth(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const target = monthlyTargetHours(contract, state.currentDate, config);
  const ratio = target === 0 ? 1 : contract.completedHours / target;
  const isWellServed = ratio >= FULL_SERVICE_RATIO;
  const quality = Math.min(100, contract.quality + (isWellServed ? 3 : -Math.round((1 - ratio) * 60)));
  const reviewed = changeReputation(state, isWellServed ? 1 : -Math.round((1 - ratio) * 8));
  const next: ClientContract = {
    ...contract,
    quality,
    completedHours: 0,
    nextInvoiceOn: monthEndOf(addDays(state.currentDate, 1)),
  };
  return quality < MINIMUM_QUALITY
    ? loseContract(reviewed, next, "Trop d'heures n'ont pas été prestées.", config)
    : replaceContract(reviewed, next);
}

function closeMission(state: GameState, contract: ClientContract): GameState {
  const isLate = contract.endsOn !== null && contract.endsOn < state.currentDate;
  return replaceContract(countMission(changeReputation(state, isLate ? -5 : 2)), {
    ...contract,
    status: "completed",
    nextInvoiceOn: null,
  });
}

/** Note de crédit : l'acompte d'une mission abandonnée est rendu, TVA comprise. */
function refundDeposit(state: GameState, contract: ClientContract, { law }: EngineConfig): GameState {
  const net = contract.depositInvoiced;
  if (net === 0) return state;
  const vat = vatOn(net, contract.vatTreatment, law);
  const owed = addLiability(state, "supplier", "Remboursement d'acompte", net + vat, state.currentDate);
  return recordExpense(addAccruals(owed, { outputVat: -vat }), net);
}

export function loseContract(state: GameState, contract: ClientContract, reason: string, config: EngineConfig): GameState {
  const left = releaseDeposit(releaseStaff(state, contract, config), contract.id);
  const ended = replaceContract(refundDeposit(changeReputation(left, -8), contract, config), {
    ...contract,
    status: "terminated",
    endsOn: state.currentDate,
    nextInvoiceOn: null,
  });
  return raiseEvent(ended, {
    kind: "contract_lost",
    severity: contractLostSeverity(state),
    title: "Contrat perdu",
    body: `${customerName(state, contract.customerId)} met fin au contrat. ${reason}`,
    amount: contract.netPrice,
    relatedEntityId: contract.id,
  });
}
