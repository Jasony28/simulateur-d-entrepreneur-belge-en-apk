/** Zones, tournées et créneaux : ce que coûtent les trajets, et qui travaille quand. */
import type { CleaningConfig, CleaningSite, SlotId, ZoneId } from "../../types/cleaning";
import type { ClientContract, Employee, GameState } from "../../types/game";
import { addDays, businessDaysIn } from "../calendar";
import { changeMorale } from "../team";
import type { EngineConfig } from "../state";
import {
  BUSINESS_DAYS_PER_MONTH,
  contextOf,
  hasFlyingTeam,
  ongoingSites,
  ownsAsset,
  presentStaff,
  updateCleaning,
  visitsPerMonth,
  WEEKS_PER_MONTH,
  zoneDistance,
  type RunningSite,
} from "./core";

const HOURS_PER_SHIFT = 7.4;
const SEATS_IN_VAN = 3;

export interface SiteTravel {
  /** Arrêts partagés sur la même tournée ; 1 = aller-retour pour ce seul chantier. */
  readonly stops: number;
  readonly crew: number;
  readonly isBike: boolean;
  readonly minutesPerVisit: number;
  /** Par mois, ou pour toute la mission si elle est ponctuelle. */
  readonly hours: number;
  readonly kilometres: number;
  /** Un jour ouvrable moyen de travail. */
  readonly dailyHours: number;
  readonly dailyKilometres: number;
}

const visitHours = (contract: Pick<ClientContract, "requiredHours">, site: CleaningSite): number =>
  site.visitsPerWeek === 0 ? Math.min(contract.requiredHours, HOURS_PER_SHIFT) : contract.requiredHours / visitsPerMonth(site);

/** Travailleurs encore en service parmi ceux affectés au chantier. */
export const assignedStaff = (state: GameState, contract: Pick<ClientContract, "assignedEmployeeIds">): readonly Employee[] =>
  state.employees.filter(
    ({ id, endsOn }) => contract.assignedEmployeeIds.includes(id) && (endsOn === null || endsOn >= state.currentDate),
  );

/** Une équipe fixe enchaîne tous ses chantiers du créneau. Sans planning, seuls des voisins partagent parfois un trajet. */
function routeKey(state: GameState, { contract, site }: Pick<RunningSite, "contract" | "site">): string {
  const team = assignedStaff(state, contract).map(({ id }) => id).sort().join(",");
  return team === "" ? `${site.slot}|${site.zone}` : `${site.slot}|${team}`;
}

function travelFor(
  state: GameState,
  { contract, site }: Pick<RunningSite, "contract" | "site">,
  /** Zones des autres arrêts de la tournée. */
  others: readonly ZoneId[],
  deep: CleaningConfig,
): SiteTravel {
  const { travel } = deep.settings;
  const isPlanned = assignedStaff(state, contract).length > 0;
  const sharing = isPlanned ? 1 : hasFlyingTeam(state) ? travel.flyingTeamSharing : travel.automaticSharing;
  const stops = Math.min(travel.maximumStops, 1 + others.length * sharing);
  const base = zoneDistance(deep, state.cleaning?.facility.zone ?? "centre", site.zone);
  const hops = (others.length > 0 ? others : [site.zone]).map((zone) => zoneDistance(deep, site.zone, zone));
  const hop = {
    minutes: hops.reduce((total, { minutes }) => total + minutes, 0) / hops.length,
    kilometres: hops.reduce((total, { kilometres }) => total + kilometres, 0) / hops.length,
  };
  const perVisit = (toZone: number, inZone: number): number => (2 * toZone + (stops - 1) * inZone) / stops;
  const crew = Math.max(1, Math.ceil(visitHours(contract, site) / HOURS_PER_SHIFT));
  const hasVan = ownsAsset(state, "van");
  const isBike = state.cleaning?.mobility === "bike" && !hasVan && base.kilometres <= travel.bikeMaximumKilometres;
  const minutesPerVisit = perVisit(base.minutes, hop.minutes) * (isBike ? travel.bikeMinutesFactor : 1);
  const cars = Math.ceil(crew / (hasVan ? SEATS_IN_VAN : 1));
  const trips = site.visitsPerWeek === 0 ? Math.max(1, Math.ceil(contract.requiredHours / HOURS_PER_SHIFT)) : visitsPerMonth(site);
  const days = site.visitsPerWeek === 0 ? trips : BUSINESS_DAYS_PER_MONTH;
  const hours = (trips * crew * minutesPerVisit) / 60;
  const kilometres = trips * cars * perVisit(base.kilometres, hop.kilometres);
  return { stops, crew, isBike, minutesPerVisit, hours, kilometres, dailyHours: hours / days, dailyKilometres: kilometres / days };
}

/** Trajets de chaque chantier en cours, selon les tournées actuelles. */
export function travelPlan(state: GameState, deep: CleaningConfig): ReadonlyMap<string, SiteTravel> {
  const sites = ongoingSites(state, deep);
  const routes = new Map<string, RunningSite[]>();
  for (const item of sites) {
    const key = routeKey(state, item);
    routes.set(key, [...(routes.get(key) ?? []), item]);
  }
  return new Map(
    sites.map((item) => {
      const others = (routes.get(routeKey(state, item)) ?? []).filter((other) => other !== item);
      return [item.contract.id, travelFor(state, item, others.map(({ site }) => site.zone), deep)];
    }),
  );
}

/** Trajets d'un chantier pas encore signé, ajouté aux tournées sans planning. */
export function expectedTravel(state: GameState, site: CleaningSite, requiredHours: number, deep: CleaningConfig): SiteTravel {
  const item = { contract: { requiredHours, assignedEmployeeIds: [] } as unknown as ClientContract, site };
  const key = routeKey(state, item);
  const others = ongoingSites(state, deep).filter((other) => routeKey(state, other) === key);
  return travelFor(state, item, others.map((other) => other.site.zone), deep);
}

// ---------------------------------------------------------------------------
// Semaine d'un travailleur
// ---------------------------------------------------------------------------

export interface WorkerWeek {
  readonly employee: Employee;
  readonly sites: readonly RunningSite[];
  readonly slots: readonly SlotId[];
  readonly weeklyHours: number;
  readonly availableHours: number;
  readonly isOverloaded: boolean;
  /** Matin et soir le même jour. */
  readonly isSplit: boolean;
  /** Créneaux dont la prestation moyenne est trop courte. */
  readonly shortSlots: readonly SlotId[];
  /** Heures payées sans travail pour atteindre la durée minimale. */
  readonly idleWeeklyHours: number;
  readonly zoneCount: number;
}

/** Heures par semaine au-delà desquelles un planning déborde vraiment. */
const OVERLOAD_TOLERANCE = 1.05;

export function workerWeek(state: GameState, employee: Employee, config: EngineConfig): WorkerWeek {
  const context = contextOf(state, config);
  const { weeklyHours: fullTime } = config.sector.jointCommittee;
  const sites =
    context === null
      ? []
      : ongoingSites(state, context.deep).filter(({ contract }) => assignedStaff(state, contract).some(({ id }) => id === employee.id));
  const travel = context === null ? new Map<string, SiteTravel>() : travelPlan(state, context.deep);
  const hoursOf = ({ contract, site }: RunningSite): number => {
    const people = Math.max(1, assignedStaff(state, contract).length);
    const weeks = site.visitsPerWeek === 0 ? 2 : WEEKS_PER_MONTH;
    return (contract.requiredHours + (travel.get(contract.id)?.hours ?? 0)) / weeks / people;
  };
  const slots = [...new Set(sites.map(({ site }) => site.slot))];
  const minimum = config.law.cleaning.minimumShiftHours.value;
  const shifts = slots.map((slot) => {
    const own = sites.filter(({ site }) => site.slot === slot);
    const days = Math.max(1, ...own.map(({ site }) => Math.max(1, site.visitsPerWeek)));
    const hours = own.reduce((total, item) => total + hoursOf(item), 0) / days;
    return { slot, days, missing: Math.max(0, minimum - hours) };
  });
  const weeklyHours = sites.reduce((total, item) => total + hoursOf(item), 0);
  const availableHours = fullTime * employee.workShare;
  return {
    employee,
    sites,
    slots,
    weeklyHours,
    availableHours,
    isOverloaded: weeklyHours > availableHours * OVERLOAD_TOLERANCE,
    isSplit: slots.includes("morning") && slots.includes("evening"),
    shortSlots: shifts.filter(({ missing }) => missing > 0.01).map(({ slot }) => slot),
    idleWeeklyHours: shifts.reduce((total, { missing, days }) => total + missing * days, 0),
    zoneCount: new Set(sites.map(({ site }) => site.zone)).size,
  };
}

/** Heures payées sans travail un jour moyen, pour toute l'équipe planifiée. */
export const idleDailyHours = (state: GameState, config: EngineConfig): number =>
  presentStaff(state).reduce((total, employee) => total + workerWeek(state, employee, config).idleWeeklyHours, 0) / 5;

// ---------------------------------------------------------------------------
// Affectations
// ---------------------------------------------------------------------------

const isShortNotice = (state: GameState, contract: ClientContract, { law }: EngineConfig): boolean => {
  const notice = law.partTime.scheduleNoticeBusinessDays.value;
  return contract.startsOn <= state.currentDate || businessDaysIn(addDays(state.currentDate, 1), contract.startsOn, law) < notice;
};

/** Travailleurs dont l'horaire annoncé change trop tard si on les affecte à ce chantier. */
export function lateNoticeFor(
  state: GameState,
  contractId: string,
  employeeIds: readonly string[],
  config: EngineConfig,
): readonly Employee[] {
  const contract = state.contracts.find(({ id }) => id === contractId);
  const slot = contract?.quoteId == null ? undefined : state.cleaning?.sites[contract.quoteId]?.slot;
  if (contract === undefined || slot === undefined || !isShortNotice(state, contract, config)) return [];
  return state.employees.filter((employee) => {
    if (!employeeIds.includes(employee.id) || contract.assignedEmployeeIds.includes(employee.id)) return false;
    // Un premier planning n'est pas un changement d'horaire.
    const { slots } = workerWeek(state, employee, config);
    return slots.length > 0 && !slots.includes(slot);
  });
}

/** Action du joueur : affecte des personnes à un chantier. Une liste vide le rend au bureau. */
export function assignSite(state: GameState, contractId: string, employeeIds: readonly string[], config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const contract = state.contracts.find(({ id }) => id === contractId);
  if (context === null || contract === undefined || contract.status === "terminated" || contract.status === "completed") return state;
  const known = state.employees.filter(({ id, endsOn }) => employeeIds.includes(id) && endsOn === null).map(({ id }) => id);
  if (known.length !== employeeIds.length) return state;
  const late = lateNoticeFor(state, contractId, known, config);
  const assigned: GameState = {
    ...state,
    contracts: state.contracts.map((item) => (item.id === contractId ? { ...item, assignedEmployeeIds: known } : item)),
  };
  return late.reduce(
    (current, { id }) => changeMorale(current, context.deep.settings.planning.shortNoticeMorale, id),
    updateCleaning(assigned, { scheduleBreaches: context.cleaning.scheduleBreaches + late.length }),
  );
}

const CONFLICTS: Readonly<Partial<Record<SlotId, SlotId>>> = { morning: "evening", evening: "morning" };

/** Action du joueur : répartit les chantiers libres par zone et par créneau, sans horaire coupé si possible. */
export function planRoutes(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const free = [...ongoingSites(state, context.deep)]
    .filter(({ contract, site }) => assignedStaff(state, contract).length === 0 && site.visitsPerWeek > 0)
    .sort((a, b) => `${a.site.slot}${a.site.zone}`.localeCompare(`${b.site.slot}${b.site.zone}`) || b.contract.requiredHours - a.contract.requiredHours);
  let next = state;
  for (const { contract, site } of free) {
    const weekly = contract.requiredHours / WEEKS_PER_MONTH;
    const candidates = presentStaff(next)
      .filter(({ endsOn }) => endsOn === null)
      .map((employee) => ({ employee, week: workerWeek(next, employee, config) }))
      .map(({ employee, week }) => {
        const conflict = CONFLICTS[site.slot];
        const isSameRoute = week.sites.some(({ site: other }) => other.zone === site.zone && other.slot === site.slot);
        const left = week.availableHours - week.weeklyHours;
        const isLate = week.slots.length > 0 && !week.slots.includes(site.slot);
        return { employee, left, isSplit: conflict !== undefined && week.slots.includes(conflict), isLate, isSameRoute };
      })
      .filter(({ isSplit, isLate }) => !isSplit && !isLate)
      .sort((a, b) => Number(b.isSameRoute) - Number(a.isSameRoute) || b.left - a.left);
    const single = candidates.find(({ left }) => left >= weekly * 0.9);
    // Un gros chantier se partage ; un petit reste au bureau si personne n'a la place.
    const team = single !== undefined ? [single] : shareLargeSite(candidates, weekly);
    if (team.length > 0) next = assignSite(next, contract.id, team.map(({ employee }) => employee.id), config);
  }
  return free.reduce((current, { contract }) => dropWastefulTeam(current, contract.id, context.deep, config), next);
}

/** Heures payées sans produire un jour moyen : route et prestations trop courtes. */
const lostDailyHours = (state: GameState, deep: CleaningConfig, config: EngineConfig): number =>
  idleDailyHours(state, config) + [...travelPlan(state, deep).values()].reduce((total, { dailyHours }) => total + dailyHours, 0);

/** Une équipe fixe qui fait perdre plus d'heures qu'elle n'en gagne rend le chantier au bureau. */
function dropWastefulTeam(state: GameState, contractId: string, deep: CleaningConfig, config: EngineConfig): GameState {
  const without: GameState = {
    ...state,
    contracts: state.contracts.map((item) => (item.id === contractId ? { ...item, assignedEmployeeIds: [] } : item)),
  };
  return lostDailyHours(without, deep, config) < lostDailyHours(state, deep, config) - 0.05 ? without : state;
}

function shareLargeSite<T extends { readonly left: number }>(candidates: readonly T[], weekly: number): readonly T[] {
  for (let size = 2; size <= candidates.length; size += 1) {
    const team = [...candidates].sort((a, b) => b.left - a.left).slice(0, size);
    if (team.every(({ left }) => left >= (weekly / size) * 0.9)) return team;
  }
  return [];
}

/** Horaires coupés : ce qu'ils retirent au moral visé, en moyenne dans l'équipe. */
export function planningMorale(state: GameState, config: EngineConfig): number {
  const context = contextOf(state, config);
  const team = presentStaff(state);
  if (context === null || team.length === 0) return 0;
  const split = team.filter((employee) => workerWeek(state, employee, config).isSplit).length;
  return (split / team.length) * context.deep.settings.planning.splitShiftMorale * 2;
}

/** Vrai pour un samedi où les gîtes changent d'occupants. */
export const isRotationDay = (date: string): boolean => new Date(`${date}T00:00:00Z`).getUTCDay() === 6;
