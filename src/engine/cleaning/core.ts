/** Accès à l'état et aux données du module nettoyage. Tout est neutre dans les autres secteurs. */
import type {
  CleaningConfig,
  CleaningService,
  CleaningSite,
  CleaningState,
  SiteLog,
  WorkerProfile,
  ZoneId,
} from "../../types/cleaning";
import type { ClientContract, Employee, GameState } from "../../types/game";
import { isEmployedOn } from "../belgianPayroll";
import { createDice, type Dice } from "../random";
import type { EngineConfig } from "../state";

export interface CleaningContext {
  readonly cleaning: CleaningState;
  readonly deep: CleaningConfig;
}

/** null hors du nettoyage : chaque crochet du moteur s'arrête alors aussitôt. */
export function contextOf(state: GameState, { sector }: EngineConfig): CleaningContext | null {
  const { cleaning } = state;
  return cleaning === null || sector.cleaning === undefined ? null : { cleaning, deep: sector.cleaning };
}

export const updateCleaning = (state: GameState, changes: Partial<CleaningState>): GameState =>
  state.cleaning === null ? state : { ...state, cleaning: { ...state.cleaning, ...changes } };

export const updateSite = (state: GameState, quoteId: string, change: (site: CleaningSite) => CleaningSite): GameState => {
  const site = state.cleaning?.sites[quoteId];
  return state.cleaning === null || site === undefined
    ? state
    : updateCleaning(state, { sites: { ...state.cleaning.sites, [quoteId]: change(site) } });
};

/** Tire au sort avec le hasard du module, puis rend l'état avancé. */
export function rollCleaning<T>(state: GameState, draw: (dice: Dice) => T): readonly [T, GameState] {
  const dice = createDice(state.cleaning?.rngState ?? 0);
  const result = draw(dice);
  return [result, updateCleaning(state, { rngState: dice.state() })];
}

export const nextCleaningId = (state: GameState, prefix: string): readonly [string, GameState] => {
  const id = state.cleaning?.nextId ?? 1;
  return [`${prefix}-${id}`, updateCleaning(state, { nextId: id + 1 })];
};

export const deepServiceOf = (deep: CleaningConfig, serviceId: string): CleaningService | undefined =>
  deep.services.find((service) => service.serviceId === serviceId);

export const siteOf = (state: GameState, contract: Pick<ClientContract, "quoteId">): CleaningSite | undefined =>
  contract.quoteId === null ? undefined : state.cleaning?.sites[contract.quoteId];

export interface RunningSite {
  readonly contract: ClientContract;
  readonly site: CleaningSite;
  readonly service: CleaningService;
}

const withSites = (state: GameState, deep: CleaningConfig, contracts: readonly ClientContract[]): readonly RunningSite[] =>
  contracts.flatMap((contract) => {
    const site = siteOf(state, contract);
    const service = site && deepServiceOf(deep, site.serviceId);
    return site === undefined || service === undefined ? [] : [{ contract, site, service }];
  });

/** Chantiers où l'on travaille en ce moment. */
export const runningSites = (state: GameState, deep: CleaningConfig): readonly RunningSite[] =>
  withSites(state, deep, state.contracts.filter(({ status }) => status === "active"));

/** Chantiers en cours et déjà signés. */
export const ongoingSites = (state: GameState, deep: CleaningConfig): readonly RunningSite[] =>
  withSites(state, deep, state.contracts.filter(({ status }) => status === "active" || status === "planned"));

export const WEEKS_PER_MONTH = 52 / 12;
export const BUSINESS_DAYS_PER_MONTH = 21;

export const visitsPerMonth = ({ visitsPerWeek }: Pick<CleaningSite, "visitsPerWeek">): number => visitsPerWeek * WEEKS_PER_MONTH;

export const emptyLog: SiteLog = {
  workedHours: 0,
  travelHours: 0,
  kilometres: 0,
  reworkHours: 0,
  complaints: 0,
  stockOutDays: 0,
  revenue: 0,
  extraCosts: 0,
};

export const addToLog = (state: GameState, quoteId: string, changes: Partial<SiteLog>): GameState =>
  updateSite(state, quoteId, (site) => {
    const log = { ...site.log };
    for (const key of Object.keys(changes) as (keyof SiteLog)[]) log[key] += changes[key] ?? 0;
    return { ...site, log };
  });

export const ownsAsset = (state: GameState, templateId: string): boolean =>
  state.assets.some(
    (asset) => asset.templateId === templateId && (asset.unavailableUntil === null || asset.unavailableUntil < state.currentDate),
  );

export const zoneDistance = (deep: CleaningConfig, from: ZoneId, to: ZoneId): { readonly minutes: number; readonly kilometres: number } => {
  const row = deep.zones.findIndex(({ id }) => id === from);
  const column = deep.zones.findIndex(({ id }) => id === to);
  return { minutes: deep.travelMinutes[row]?.[column] ?? 0, kilometres: deep.travelKilometres[row]?.[column] ?? 0 };
};

// ---------------------------------------------------------------------------
// Travailleurs
// ---------------------------------------------------------------------------

export const OWNER_ID = "owner";

const NEW_PROFILE: WorkerProfile = {
  certificationIds: [],
  training: null,
  strain: 20,
  role: "regular",
  seniorityFrom: null,
  extraMonthlyHours: 0,
};

export const profileOf = (state: GameState, workerId: string): WorkerProfile => state.cleaning?.workers[workerId] ?? NEW_PROFILE;

export const updateWorker = (state: GameState, workerId: string, changes: Partial<WorkerProfile>): GameState =>
  state.cleaning === null
    ? state
    : updateCleaning(state, {
        workers: { ...state.cleaning.workers, [workerId]: { ...profileOf(state, workerId), ...changes } },
      });

export const presentStaff = (state: GameState): readonly Employee[] =>
  state.employees.filter((employee) => isEmployedOn(employee, state.currentDate));

export const hasFlyingTeam = (state: GameState): boolean =>
  presentStaff(state).some(({ id }) => profileOf(state, id).role === "flying");
