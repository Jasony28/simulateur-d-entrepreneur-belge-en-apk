/** Entrée du module nettoyage : mise en place, journée, décisions et mesures. Neutre dans les autres secteurs. */
import type { CleaningConfig, CleaningEffect, CleaningSite, CleaningState } from "../../types/cleaning";
import type { Cents, ClientContract, EventRequirement, GameState, Metric } from "../../types/game";
import { monthsBetween } from "../calendar";
import { loseContract } from "../contracts";
import { applyRate } from "../money";
import { createDice } from "../random";
import type { EngineConfig } from "../state";
import { addToLog, contextOf, deepServiceOf, presentStaff, runningSites, siteOf, updateCleaning, updateSite, type RunningSite } from "./core";
import { runRotations, rollSurpriseVisits } from "./quality";
import { drawSite, timeFactor } from "./quote";
import { hasLaundry, receiveAndReorder } from "./supplies";
import { answerTakeover } from "./takeover";
import { runTenders } from "./tenders";
import { ecoVouchers, endStudent, heldCertifications, liveWorkforce, loyaltyBonus, recordIncident } from "./workforce";
import { drawLeaks } from "./audit";
import { workerWeek } from "./planning";

const STARTING_STOCK = { products: 60, hygiene: 20, linen: 4 };

function emptyCleaning(seed: number): CleaningState {
  return {
    // Décalage : le module ne rejoue pas les tirages de l'économie ni des histoires.
    rngState: (seed ^ 0x3c6ef372) >>> 0,
    nextId: 1,
    sites: {},
    workers: {},
    ownerRole: "mixed",
    mobility: "car",
    clocking: "paper",
    leakMinutes: 10,
    isClockingChecked: false,
    range: "ready",
    stock: STARTING_STOCK,
    orders: [],
    isAutoRestock: true,
    facility: { id: "home", zone: "centre" },
    benefitIds: [],
    students: [],
    agency: null,
    takeovers: [],
    tenders: [],
    publicContracts: [],
    endings: {},
    pendingReworkHours: 0,
    incidents: [],
    scheduleBreaches: 0,
    attendance: { expected: 0, missed: 0 },
    yearEndBase: 0,
    yearEndDue: 0,
    months: [],
    counters: { publicWon: 0, rotations: 0, sinkFreeMonths: 0 },
  };
}

/** Nouvelle entreprise de nettoyage. Sans effet dans les autres secteurs. */
export function startCleaning(state: GameState, config: EngineConfig): GameState {
  if (config.sector.cleaning === undefined) return state;
  return drawLeaks({ ...state, cleaning: emptyCleaning(state.rngState) }, config);
}

/**
 * Partie commencée avant le module : chaque devis et chaque contrat reçoit une fiche technique.
 * Ni prix, ni heures, ni argent ne changent ; le client garde ses consommables et son linge.
 */
export function adoptCleaning(state: GameState, deep: CleaningConfig, monthlyHours: number, yearEndReferenceStart: string): GameState {
  const base = emptyCleaning(state.rngState);
  const dice = createDice(base.rngState);
  const withState: GameState = { ...state, cleaning: base };
  const sites: Record<string, CleaningSite> = {};
  const describe = (quoteId: string, serviceId: string, hours: number): void => {
    const service = deepServiceOf(deep, serviceId);
    if (service === undefined || hours <= 0) return;
    const site = { ...drawSite(dice, { quoteId, service, standardHours: hours, labourPrice: null }, deep), includesHygiene: false };
    // Le matériel déjà là est compris dans les heures connues.
    sites[quoteId] = { ...site, standardHours: hours / timeFactor(withState, site, deep) };
  };
  for (const quote of state.quotes) {
    if (quote.status === "draft" || quote.status === "sent" || quote.status === "negotiating") {
      describe(quote.id, quote.serviceTemplateId, quote.labourHours);
    }
  }
  for (const contract of state.contracts) {
    if (contract.quoteId !== null && (contract.status === "active" || contract.status === "planned")) {
      describe(contract.quoteId, contract.serviceTemplateId, contract.requiredHours);
    }
  }
  // La base de la prime de fin d'année repart du mois en cours : les mois passés sont estimés.
  const year = Number(state.currentDate.slice(0, 4));
  const start = state.currentDate.slice(5) >= yearEndReferenceStart ? `${year}-${yearEndReferenceStart}` : `${year - 1}-${yearEndReferenceStart}`;
  const gross = presentStaff(state).reduce((total, { grossRate, workShare, startsOn }) => {
    const months = monthsBetween(startsOn > start ? startsOn : start, state.currentDate);
    return total + grossRate * workShare * monthlyHours * months;
  }, 0);
  return { ...withState, cleaning: { ...base, rngState: dice.state(), sites, yearEndBase: Math.round(gross) } };
}

/** Chaque matin, avant les prestations. */
export function liveCleaningDay(state: GameState, config: EngineConfig): GameState {
  if (contextOf(state, config) === null) return state;
  const supplied = receiveAndReorder(state, config);
  const staffed = liveWorkforce(supplied, config);
  return runTenders(rollSurpriseVisits(runRotations(staffed, config), config), config);
}

// ---------------------------------------------------------------------------
// Prime de fin d'année
// ---------------------------------------------------------------------------

interface YearEndProvision {
  /** Prime du secteur acquise à ce jour par l'équipe, brute. */
  readonly sectorBonus: Cents;
  /** Vrai si le fonds social la paie : l'employeur l'a déjà financée par ses cotisations. */
  readonly isPaidByFund: boolean;
  /** Prime de fidélité et éco-chèques, à la charge de l'entreprise. */
  readonly ownBonus: Cents;
  /** À mettre de côté chaque mois jusqu'à la prochaine échéance. */
  readonly monthlyAdvice: Cents;
  /** Ce qui devrait déjà être de côté aujourd'hui. */
  readonly recommended: Cents;
}

export function yearEndProvision(state: GameState, config: EngineConfig): YearEndProvision | null {
  const context = contextOf(state, config);
  if (context === null) return null;
  const { cleaning } = context;
  const { jointCommittee } = config.sector;
  const month = Number(state.currentDate.slice(5, 7));
  const paymentMonth = config.law.cleaning.yearEndPaymentMonth.value;
  const sectorBonus = applyRate(cleaning.yearEndBase + cleaning.yearEndDue, jointCommittee.yearEndBonusRate);
  const isPaidByFund = jointCommittee.yearEndBonusPaidBy === "sector_fund";
  const loyalty = cleaning.benefitIds.includes("loyalty_bonus") ? loyaltyBonus(state, config) : 0;
  const vouchers = cleaning.benefitIds.includes("eco_vouchers") ? ecoVouchers(state, config) : 0;
  const employerBonus = isPaidByFund ? 0 : sectorBonus;
  const elapsed = (month % paymentMonth) / paymentMonth;
  const sinceJune = (((month + 6) % 12) / 12);
  return {
    sectorBonus,
    isPaidByFund,
    ownBonus: loyalty + vouchers + employerBonus,
    monthlyAdvice: Math.round((loyalty + vouchers + employerBonus) / 12),
    recommended: Math.round(loyalty * elapsed + vouchers * sinceJune + employerBonus),
  };
}

// ---------------------------------------------------------------------------
// Contrôle social
// ---------------------------------------------------------------------------

/** Horaires mal annoncés, coupés ou trop courts, que des feuilles de papier ne permettent pas de justifier. */
export function hasScheduleIssue(state: GameState, config: EngineConfig): boolean {
  const context = contextOf(state, config);
  if (context === null || context.cleaning.clocking === "software") return false;
  if (context.cleaning.scheduleBreaches > 0) return true;
  return presentStaff(state).some((employee) => {
    const week = workerWeek(state, employee, config);
    return week.isSplit || week.shortSlots.length > 0;
  });
}

/** Vrai si le contrôleur relève l'infraction, d'après son tirage. */
export const isScheduleFined = (state: GameState, roll: number, config: EngineConfig): boolean =>
  hasScheduleIssue(state, config) && roll < (config.sector.cleaning?.settings.clocking.paperFineProbability ?? 0);

// ---------------------------------------------------------------------------
// Décisions et cibles des événements
// ---------------------------------------------------------------------------

const targetSite = (state: GameState, targetId: string | null): { contract: ClientContract; site: CleaningSite } | null => {
  const contract = state.contracts.find(({ id }) => id === targetId);
  const site = contract && siteOf(state, contract);
  return contract === undefined || site === undefined ? null : { contract, site };
};

export function applyCleaningEffect(state: GameState, effect: CleaningEffect, targetId: string | null, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const target = targetSite(state, targetId);
  switch (effect.kind) {
    case "staff_takeover":
      return answerTakeover(state, targetId, effect.accept, config);
    case "site_quality":
      return target === null
        ? state
        : updateSite(state, target.site.quoteId, (site) => ({ ...site, qualityMemory: Math.min(20, Math.max(-25, site.qualityMemory + effect.delta)) }));
    case "site_rework": {
      if (target === null) return state;
      const hours = Math.round(target.contract.requiredHours * effect.share * 10) / 10;
      return updateCleaning(addToLog(state, target.site.quoteId, { reworkHours: hours }), {
        pendingReworkHours: context.cleaning.pendingReworkHours + hours,
      });
    }
    case "lose_contract":
      return target === null || (target.contract.status !== "active" && target.contract.status !== "planned")
        ? state
        : loseContract(state, target.contract, effect.reason, config);
    case "end_student":
      return targetId === null ? state : endStudent(state, targetId, config);
    case "add_stock":
      return updateCleaning(state, { stock: { ...context.cleaning.stock, [effect.supply]: context.cleaning.stock[effect.supply] + effect.units } });
    case "work_incident":
      return recordIncident(state, targetId, effect.days);
  }
}

type CleaningRequirement = Extract<
  EventRequirement,
  "holiday_home_site" | "sensitive_site" | "food_site" | "early_office_site" | "loyal_site" | "largest_site" | "delicate_floor_site"
>;

const LOYAL_MONTHS = 6;

/** Chantiers en cours qui peuvent vivre ce genre d'incident. */
export function cleaningTargets(state: GameState, requirement: CleaningRequirement, config: EngineConfig): readonly { readonly id: string; readonly name: string }[] {
  const context = contextOf(state, config);
  if (context === null) return [];
  const sites = runningSites(state, context.deep);
  const recurring = sites.filter(({ contract }) => contract.billing === "monthly_recurring");
  const matches = (): readonly RunningSite[] => {
    switch (requirement) {
      case "holiday_home_site":
        return recurring.filter(({ service }) => service.familyId === "holiday_homes");
      case "sensitive_site":
        return recurring.filter(({ service }) => service.familyId === "medical" || service.familyId === "industrial" || service.serviceId === "large_offices");
      case "food_site":
        return recurring.filter(({ service }) => service.familyId === "industrial");
      case "early_office_site":
        return recurring.filter(({ service, site }) => service.familyId === "offices" && (site.slot === "morning" || site.slot === "evening"));
      case "loyal_site":
        return recurring.filter(({ contract }) => monthsBetween(contract.startsOn, state.currentDate) >= LOYAL_MONTHS && contract.quality >= 70);
      case "largest_site":
        return [...recurring].sort((a, b) => b.contract.netPrice - a.contract.netPrice).slice(0, 1);
      case "delicate_floor_site":
        return sites.filter(({ site }) => site.floorId === "delicate");
    }
  };
  return matches().map(({ contract }) => ({
    id: contract.id,
    name: state.customers.find(({ id }) => id === contract.customerId)?.name ?? "Client",
  }));
}

// ---------------------------------------------------------------------------
// Objectifs et badges
// ---------------------------------------------------------------------------

type CleaningMetric = Extract<
  Metric,
  | "public_contracts" | "sink_free_months" | "in_house_laundry" | "holiday_home_rotations" | "tracked_fleet"
  | "certifications" | "planned_sites" | "service_quality" | "hourly_margin"
>;

export function cleaningMetric(state: GameState, metric: CleaningMetric, config: EngineConfig): number {
  const context = contextOf(state, config);
  if (context === null) return 0;
  const { cleaning } = context;
  const last = cleaning.months.at(-1);
  switch (metric) {
    case "public_contracts":
      return cleaning.counters.publicWon;
    case "sink_free_months":
      return cleaning.counters.sinkFreeMonths;
    case "in_house_laundry":
      return hasLaundry(state, context) ? 1 : 0;
    case "holiday_home_rotations":
      return cleaning.counters.rotations;
    case "tracked_fleet":
      return cleaning.clocking === "software" && state.assets.some(({ kind }) => kind === "vehicle") ? 1 : 0;
    case "certifications":
      return heldCertifications(state).size;
    case "planned_sites":
      return runningSites(state, context.deep).filter(({ contract }) => contract.assignedEmployeeIds.length > 0).length;
    case "service_quality":
      return last?.averageQuality ?? 0;
    case "hourly_margin": {
      const hours = last === undefined ? 0 : last.workedHours + last.travelHours;
      return last === undefined || hours === 0 ? 0 : Math.round(last.margin / hours / 100);
    }
  }
}
