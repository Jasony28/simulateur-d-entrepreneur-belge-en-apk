/** Règles propres aux secteurs : démarches, coûts directs, conduite, carburant, revenus récurrents, R&D. */
import type {
  AssetTemplate,
  Cents,
  ClientContract,
  EntityId,
  Euros,
  GameState,
  IsoDate,
  JobQuantities,
  LawConfig,
  PermitTemplate,
  Policies,
  Rate,
  SectorConfig,
  SectorMechanic,
  ServiceTemplate,
} from "../types/game";
import { depositsHeld } from "./cleaning/tenders";
import { boostFactor } from "./life";
import { doubleHolidayPay, isEmployedOn, type PayrollRun } from "./belgianPayroll";
import { addDays, addMonths, isMonthEnd, yearOf } from "./calendar";
import { applyRate, sumCents, toCents } from "./money";
import { createDice } from "./random";
import {
  buyOnCredit,
  canPay,
  grossAmount,
  isReceivable,
  raiseEvent,
  refreshCashPosition,
  type EngineConfig,
} from "./state";
import { vatOn } from "./belgianTax";

const BUSINESS_DAYS_PER_WEEK = 5;
const CHURN_WINDOW_DAYS = 90;
/** Qualité de service pour laquelle le taux de résiliation du secteur s'applique tel quel. */
const NEUTRAL_QUALITY = 70;
const FUEL_PRICE_BOUNDS = { min: 0.7, max: 1.6 };

type MechanicOf<K extends SectorMechanic["kind"]> = Extract<SectorMechanic, { readonly kind: K }>;

export const mechanicOf = <K extends SectorMechanic["kind"]>(
  sector: SectorConfig,
  kind: K,
): MechanicOf<K> | undefined =>
  sector.mechanics.find((mechanic): mechanic is MechanicOf<K> => mechanic.kind === kind);

/** Action du joueur : change une règle de conduite de l'entreprise. */
export const setPolicy = (state: GameState, policy: keyof Policies, value: boolean): GameState => ({
  ...state,
  operations: { ...state.operations, policies: { ...state.operations.policies, [policy]: value } },
});

// ---------------------------------------------------------------------------
// Démarches : licences, assurances, inscriptions
// ---------------------------------------------------------------------------

export const hasPermit = (state: GameState, permitId: string): boolean =>
  state.operations.permits.some(({ templateId }) => templateId === permitId);

export const missingPermits = (
  state: GameState,
  service: ServiceTemplate,
  { sector }: EngineConfig,
): readonly PermitTemplate[] =>
  sector.permits.filter(({ id }) => service.requiredPermitIds.includes(id) && !hasPermit(state, id));

export interface FinancialCapacity {
  /** Fonds propres estimés de l'entreprise. */
  readonly proven: Cents;
  readonly required: Cents;
  /** Ce qu'il faudrait avec un véhicule de plus. */
  readonly requiredWithOneMore: Cents;
}

export interface BalanceSheet {
  readonly assets: Cents;
  readonly debts: Cents;
}

/** Bilan simplifié : ce que l'entreprise possède et ce qu'elle doit, crédits compris. */
export function balanceSheet(state: GameState): BalanceSheet {
  const { finances, invoices, assets, liabilities, loans } = state;
  const { bankBalance, overdraftInterest } = finances;
  const { deductibleVat, ...owed } = finances.accruals;
  const unpaid = liabilities.filter(({ status }) => status !== "paid").map(({ amount }) => amount);
  const refunds = -sumCents(unpaid.filter((amount) => amount < 0));
  const receivables = sumCents(invoices.filter(isReceivable).map(grossAmount));
  const bookValue = sumCents(assets.map((asset) => (asset.financing === "owned" ? asset.bookValue : 0)));
  return {
    assets: Math.max(0, bankBalance) + receivables + bookValue + deductibleVat + refunds + depositsHeld(state),
    debts:
      Math.max(0, -bankBalance) +
      overdraftInterest +
      sumCents(unpaid.filter((amount) => amount > 0)) +
      sumCents(loans.map(({ outstanding }) => outstanding)) +
      sumCents(Object.values(owed)),
  };
}

const netWorth = (state: GameState): Cents => {
  const { assets, debts } = balanceSheet(state);
  return assets - debts;
};

const isHeavy = (template: AssetTemplate | undefined, law: LawConfig): boolean =>
  (template?.massTonnes ?? 0) > law.kilometreCharge.minWeightTonnes.value;

/** Capacité financière du transporteur ; null si le secteur n'en demande pas. */
export function financialCapacity(state: GameState, { law, sector }: EngineConfig): FinancialCapacity | null {
  if (mechanicOf(sector, "transport_licence") === undefined) return null;
  const { firstVehicleCapacity, extraVehicleCapacity } = law.transport;
  const heavyCount = state.assets.filter(({ templateId }) =>
    isHeavy(sector.assets.find(({ id }) => id === templateId), law),
  ).length;
  const requiredFor = (count: number): Cents =>
    count === 0 ? 0 : toCents(firstVehicleCapacity.value + (count - 1) * extraVehicleCapacity.value);
  return {
    proven: netWorth(state),
    required: requiredFor(heavyCount),
    requiredWithOneMore: requiredFor(heavyCount + 1),
  };
}

/** Vrai si un poids lourd de plus dépasserait la capacité financière prouvée. */
export function exceedsFinancialCapacity(state: GameState, template: AssetTemplate, config: EngineConfig): boolean {
  const capacity = financialCapacity(state, config);
  return capacity !== null && isHeavy(template, config.law) && capacity.proven < capacity.requiredWithOneMore;
}

export type PermitObstacle = "already_held" | "headcount" | "financial_capacity" | "cash";

export function permitObstacle(
  state: GameState,
  template: PermitTemplate,
  { law, sector }: EngineConfig,
): PermitObstacle | null {
  if (hasPermit(state, template.id)) return "already_held";
  const headcount = state.employees.filter((employee) => isEmployedOn(employee, state.currentDate)).length;
  if (headcount < template.minimumHeadcount) return "headcount";
  const capacity = financialCapacity(state, { law, sector });
  const isLicence = mechanicOf(sector, "transport_licence")?.permitId === template.id;
  if (isLicence && capacity !== null && capacity.proven < Math.max(capacity.required, toCents(law.transport.firstVehicleCapacity.value))) {
    return "financial_capacity";
  }
  const net = toCents(template.cost);
  return canPay(state, net + (template.hasVat ? vatOn(net, "standard_21", law) : 0)) ? null : "cash";
}

/** Action du joueur : obtient une licence, une assurance ou une inscription. */
export function acquirePermit(state: GameState, permitId: string, config: EngineConfig): GameState {
  const template = config.sector.permits.find(({ id }) => id === permitId);
  if (template === undefined || permitObstacle(state, template, config) !== null) return state;
  const paid = buyOnCredit(
    state,
    { label: template.label, net: toCents(template.cost), hasVat: template.hasVat, dueOn: state.currentDate },
    config.law,
  );
  const permit = {
    templateId: template.id,
    obtainedOn: state.currentDate,
    expiresOn: template.validityMonths === null ? null : addMonths(state.currentDate, template.validityMonths, 31),
  };
  return refreshCashPosition({
    ...paid,
    operations: { ...paid.operations, permits: [...paid.operations.permits, permit] },
  });
}

/** Le dernier jour du mois : cotisations des démarches en cours et fin de validité. */
export function renewPermits(state: GameState, { law, sector }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const { currentDate } = state;
  return state.operations.permits.reduce((current, permit) => {
    const template = sector.permits.find(({ id }) => id === permit.templateId);
    if (template === undefined) return current;
    const charged = buyOnCredit(
      current,
      { label: template.label, net: toCents(template.monthlyCost), hasVat: template.hasVat, dueOn: currentDate },
      law,
    );
    if (permit.expiresOn === null || permit.expiresOn > currentDate) return charged;
    return raiseEvent(
      {
        ...charged,
        operations: {
          ...charged.operations,
          permits: charged.operations.permits.filter(({ templateId }) => templateId !== permit.templateId),
        },
      },
      {
        kind: "permit_expired",
        severity: "critical",
        title: "Démarche à renouveler",
        body: `${template.label} : la validité est terminée. Renouvelez-la avant de signer de nouveaux contrats qui l'exigent.`,
        relatedEntityId: null,
      },
    );
  }, state);
}

// ---------------------------------------------------------------------------
// Coûts directs d'une mission
// ---------------------------------------------------------------------------

export interface DirectCost {
  readonly label: string;
  readonly net: Cents;
  readonly hasVat: boolean;
}

function viapassRate(template: AssetTemplate | undefined, state: GameState, law: LawConfig): Euros {
  if (!isHeavy(template, law)) return 0;
  const rates = law.kilometreCharge.euro6RatesPerKm.value[state.company.region];
  const mass = template?.massTonnes ?? 0;
  if (mass < 12) return rates.upTo12t;
  return mass <= 32 ? rates.from12To32t : rates.over32t;
}

/** Carburant et péage au kilomètre pour une distance faite avec le véhicule du service. */
function roadCostsOf(
  state: GameState,
  service: ServiceTemplate,
  kilometres: number,
  { law, sector }: EngineConfig,
): Omit<RoadCosts, "kilometres"> {
  const vehicle = sector.assets.find(
    ({ id, litresPer100Km }) => litresPer100Km !== null && service.requiredAssetTemplateIds.includes(id),
  );
  const litres = (kilometres * (vehicle?.litresPer100Km ?? 0)) / 100;
  const kilometreRate = mechanicOf(sector, "kilometre_charge") ? viapassRate(vehicle, state, law) : 0;
  return { fuel: toCents(litres * (state.operations.fuelPrice ?? 0)), kilometreCharge: toCents(kilometres * kilometreRate) };
}

const materialPriceFactor = (state: GameState): number => {
  const { materialShock } = state.operations;
  const shock = materialShock !== null && materialShock.until >= state.currentDate ? 1 + materialShock.rate : 1;
  return shock * boostFactor(state, "materials");
};

/** Prospection et avant-vente d'un contrat signé à ce prix, HTVA. */
export function acquisitionCostOf(service: ServiceTemplate, netPrice: Cents, { sector }: EngineConfig): Cents {
  const rule = mechanicOf(sector, "customer_acquisition");
  if (rule === undefined) return 0;
  return applyRate(netPrice, service.billing === "monthly_recurring" ? rule.recurringMonths : rule.oneOffShare);
}

/** Fournitures, carburant, Viapass, déchets et assurance pour `share` d'une mission facturée `net`. */
export function directCosts(
  state: GameState,
  service: ServiceTemplate,
  net: Cents,
  quantities: JobQuantities,
  share: Rate,
  config: EngineConfig,
): readonly DirectCost[] {
  const { law, sector } = config;
  const road = roadCostsOf(state, service, quantities.kilometres * share, config);
  const waste = mechanicOf(sector, "green_waste");
  const decennial = mechanicOf(sector, "decennial_liability");
  const trades = mechanicOf(sector, "specialist_trades");
  const tradeShare = trades?.shares.find(({ serviceId }) => serviceId === service.id)?.priceShare ?? 0;
  const isInsured = decennial !== undefined && service.requiredPermitIds.includes(decennial.permitId);
  return [
    { label: trades?.label ?? "", net: applyRate(net, tradeShare), hasVat: true },
    { label: "Fournitures", net: applyRate(net, service.materialShare * materialPriceFactor(state)), hasVat: true },
    { label: "Carburant", net: road.fuel, hasVat: true },
    {
      label: "Viapass",
      net: road.kilometreCharge,
      hasVat: law.kilometreCharge.regionsWithVat.value.includes(state.company.region),
    },
    {
      label: "Traitement des déchets verts",
      net: toCents(quantities.wasteTonnes * share * (waste?.costPerTonne ?? 0)),
      hasVat: true,
    },
    { label: "Assurance décennale", net: applyRate(net, isInsured ? decennial.insuranceRate : 0), hasVat: false },
  ].filter((cost) => cost.net > 0);
}

// ---------------------------------------------------------------------------
// Transport : carburant et temps de conduite
// ---------------------------------------------------------------------------

/** Le dernier jour du mois, le prix du carburant bouge au hasard autour de sa valeur. */
export function updateFuelPrice(state: GameState, { sector }: EngineConfig): GameState {
  const { fuelPrice } = state.operations;
  const fuel = mechanicOf(sector, "fuel_clause");
  if (fuel === undefined || fuelPrice === null || !isMonthEnd(state.currentDate)) return state;
  const dice = createDice(state.rngState);
  const moved = fuelPrice * (1 + dice.between({ min: -fuel.monthlyVolatility, max: fuel.monthlyVolatility }));
  const bounded = Math.min(
    fuel.startingFuelPrice * FUEL_PRICE_BOUNDS.max,
    Math.max(fuel.startingFuelPrice * FUEL_PRICE_BOUNDS.min, moved),
  );
  return {
    ...state,
    rngState: dice.state(),
    operations: { ...state.operations, fuelPrice: Math.round(bounded * 1000) / 1000 },
  };
}

/** Choc soudain sur le prix du carburant, dans les mêmes limites que ses variations normales. */
export function shockFuelPrice(state: GameState, rate: Rate, { sector }: EngineConfig): GameState {
  const { fuelPrice } = state.operations;
  const fuel = mechanicOf(sector, "fuel_clause");
  if (fuel === undefined || fuelPrice === null) return state;
  const raised = Math.min(fuel.startingFuelPrice * FUEL_PRICE_BOUNDS.max, fuelPrice * (1 + rate));
  return { ...state, operations: { ...state.operations, fuelPrice: Math.round(raised * 1000) / 1000 } };
}

/** Coefficient de prix d'un contrat avec clause carburant ; 1 sans clause. */
export function fuelAdjustment(state: GameState, fuelPriceAtSignature: Euros | null, { sector }: EngineConfig): number {
  const { fuelPrice } = state.operations;
  const fuel = mechanicOf(sector, "fuel_clause");
  if (fuel === undefined || fuelPrice === null || fuelPriceAtSignature === null) return 1;
  return 1 + fuel.fuelShareOfPrice * (fuelPrice / fuelPriceAtSignature - 1);
}

export interface RoadCosts {
  readonly fuel: Cents;
  readonly kilometreCharge: Cents;
  readonly kilometres: number;
}

/** Coûts de route d'un mois normal des tournées régulières. */
export function monthlyRoadCosts(state: GameState, config: EngineConfig): RoadCosts {
  let total: RoadCosts = { fuel: 0, kilometreCharge: 0, kilometres: 0 };
  for (const contract of state.contracts.filter(isRecurringRunning)) {
    const service = config.sector.services.find(({ id }) => id === contract.serviceTemplateId);
    if (service === undefined) continue;
    const { fuel, kilometreCharge } = roadCostsOf(state, service, contract.quantities.kilometres, config);
    total = {
      fuel: total.fuel + fuel,
      kilometreCharge: total.kilometreCharge + kilometreCharge,
      kilometres: total.kilometres + contract.quantities.kilometres,
    };
  }
  return total;
}

export interface DrivingTime {
  readonly dailyHours: number;
  readonly weeklyHours: number;
  readonly maxDailyHours: number;
  readonly maxWeeklyHours: number;
  readonly isExceeded: boolean;
}

/** Temps de conduite d'un chauffeur à temps plein ; null si le secteur ne le suit pas. */
export function drivingTime(state: GameState, { law, sector }: EngineConfig): DrivingTime | null {
  const rule = mechanicOf(sector, "driving_time");
  if (rule === undefined) return null;
  const factor = state.operations.policies.exceedDrivingTime ? 1 + rule.overtimeShare : 1;
  const weeklyHours = sector.jointCommittee.weeklyHours * sector.market.productiveShare * factor;
  const dailyHours = weeklyHours / BUSINESS_DAYS_PER_WEEK;
  const maxDailyHours = law.transport.maxDailyDrivingHours.value;
  const maxWeeklyHours = law.transport.maxWeeklyDrivingHours.value;
  return {
    dailyHours,
    weeklyHours,
    maxDailyHours,
    maxWeeklyHours,
    isExceeded: dailyHours > maxDailyHours || weeklyHours > maxWeeklyHours,
  };
}

// ---------------------------------------------------------------------------
// Agence web : revenus récurrents, double pécule, dispense R&D
// ---------------------------------------------------------------------------

const isRecurringRunning = ({ billing, status }: GameState["contracts"][number]): boolean =>
  billing === "monthly_recurring" && (status === "planned" || status === "active");

export interface RecurringRevenue {
  readonly monthly: Cents;
  readonly customers: number;
  /** Part mensuelle perdue, en moyenne sur trois mois. */
  readonly monthlyChurn: Rate;
}

export function recurringRevenue(state: GameState): RecurringRevenue {
  const running = state.contracts.filter(isRecurringRunning);
  const since = addDays(state.currentDate, -CHURN_WINDOW_DAYS);
  const lost = sumCents(
    state.contracts
      .filter(({ billing, status, endsOn }) =>
        billing === "monthly_recurring" && status === "terminated" && endsOn !== null && endsOn > since,
      )
      .map(({ netPrice }) => netPrice),
  );
  const monthly = sumCents(running.map(({ netPrice }) => netPrice));
  return {
    monthly,
    customers: running.length,
    monthlyChurn: lost === 0 ? 0 : (lost / (monthly + lost)) * (30 / CHURN_WINDOW_DAYS),
  };
}

/** Le dernier jour du mois, des clients récurrents partent ; un mauvais service en fait partir davantage. */
export function churnRate({ quality, priceRatio }: ClientContract, rule: MechanicOf<"recurring_revenue">): Rate {
  // Une baisse de qualité pèse plus qu'une bonne qualité ne protège.
  const gap = NEUTRAL_QUALITY - quality;
  const qualityFactor = Math.max(0.5, 1 + gap / (gap > 0 ? 15 : 60));
  const priceFactor = 1 + Math.max(0, priceRatio - 1) * rule.priceSensitivity;
  return Math.min(1, rule.monthlyChurn * qualityFactor * priceFactor);
}

export function applyChurn(state: GameState, { sector }: EngineConfig): GameState {
  const rule = mechanicOf(sector, "recurring_revenue");
  if (rule === undefined || !isMonthEnd(state.currentDate)) return state;
  const dice = createDice(state.rngState);
  const lostIds = new Set<EntityId>();
  for (const contract of state.contracts) {
    if (contract.billing !== "monthly_recurring" || contract.status !== "active") continue;
    if (dice.roll() < churnRate(contract, rule)) lostIds.add(contract.id);
  }
  const rolled: GameState = { ...state, rngState: dice.state() };
  if (lostIds.size === 0) return rolled;
  const lost = state.contracts.filter(({ id }) => lostIds.has(id));
  const names = lost.map(({ customerId }) => state.customers.find(({ id }) => id === customerId)?.name ?? "Client");
  return raiseEvent(
    {
      ...rolled,
      contracts: state.contracts.map((contract) =>
        lostIds.has(contract.id)
          ? { ...contract, status: "terminated", endsOn: state.currentDate, nextInvoiceOn: null }
          : contract,
      ),
    },
    {
      kind: "customer_churn",
      severity: "warning",
      title: "Abonnement résilié",
      body: `Résiliation : ${names.join(", ")}. Votre revenu mensuel récurrent baisse.`,
      amount: sumCents(lost.map(({ netPrice }) => netPrice)),
      relatedEntityId: null,
    },
  );
}

export interface DoublePayForecast {
  readonly dueOn: IsoDate;
  readonly amount: Cents;
}

/** Prochain double pécule à payer aux employés ; null pour une équipe d'ouvriers ou sans droit acquis. */
export function nextDoubleHolidayPay(state: GameState, { law, sector }: EngineConfig): DoublePayForecast | null {
  const month = String(law.holidays.whiteCollarDoublePayMonth.value).padStart(2, "0");
  const thisYear = addMonths(`${yearOf(state.currentDate)}-${month}-01`, 0, 31);
  // Le jour même, la paie est déjà passée.
  const dueOn = thisYear > state.currentDate ? thisYear : addMonths(thisYear, 12, 31);
  const amount = sumCents(
    state.employees
      .filter((employee) => isEmployedOn(employee, dueOn))
      .map((employee) => doubleHolidayPay(employee, yearOf(dueOn), sector.jointCommittee, law)),
  );
  return amount === 0 ? null : { dueOn, amount };
}

/** Précompte des chercheurs que l'entreprise garde quand son projet est inscrit. */
export function researchExemption(state: GameState, run: PayrollRun, config: EngineConfig): Cents {
  const rule = mechanicOf(config.sector, "rd_withholding_exemption");
  return rule !== undefined && hasPermit(state, rule.permitId) ? potentialResearchSaving(state, run, config) : 0;
}

/** Même calcul, que le projet soit déjà inscrit ou non. */
export function potentialResearchSaving(state: GameState, run: PayrollRun, { law, sector }: EngineConfig): Cents {
  const rule = mechanicOf(sector, "rd_withholding_exemption");
  if (rule === undefined) return 0;
  const eligibleIds = new Set(
    state.employees
      .filter(({ wageCategoryCode }) => rule.eligibleWageCategoryCodes.includes(wageCategoryCode))
      .map(({ id }) => id),
  );
  const withheld = sumCents(
    run.payslips.filter(({ employeeId }) => eligibleIds.has(employeeId)).map(({ withholdingTax }) => withholdingTax),
  );
  return applyRate(withheld, law.research.withholdingExemptionRate.value * rule.researchTimeShare);
}

