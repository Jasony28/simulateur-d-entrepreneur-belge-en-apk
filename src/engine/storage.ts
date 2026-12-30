/**
 * Sauvegarde locale. Sur Android : @capacitor/preferences. Dans le navigateur (dev) : localStorage.
 *
 * Pour changer la structure de SaveFile : augmenter CURRENT_SCHEMA_VERSION et ajouter dans
 * MIGRATIONS la fonction qui part de l'ancienne version.
 */
import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { belgianLaw } from "../data/laws";
import { sectors } from "../data/sectors";
import type { AppSettings, Company, GameState, SaveFile } from "../types/game";
import { adoptCleaning } from "./cleaning";
import { WEEKS_PER_MONTH } from "./cleaning/core";
import { DEFAULT_FAST_FORWARD_DAYS } from "./fastForward";
import { createLife } from "./life";
import { createDice } from "./random";
import { createClientele } from "./clientele";
import { createWorkplace } from "./workplace";
import { createPeople } from "./people";
import { createProjects } from "./projects";
import { adoptProgress } from "./progress";
import { drawTraits, STARTING_MORALE } from "./team";



export const CURRENT_SCHEMA_VERSION = 12;

type RawSave = Readonly<Record<string, unknown>>;
export type Migration = (save: RawSave) => RawSave;

/** Clé = version de départ ; la fonction rend une sauvegarde à la version suivante. */
const MIGRATIONS: Readonly<Record<number, Migration>> = { 1: addSectorOperations, 2: addCreditAndCrisis, 3: addBalancing, 4: addLife, 5: addCleaning, 6: addProgress, 7: addChallenges, 8: addProjects, 9: addPeople, 10: addClientele, 11: addWorkplace };

const SAVE_KEY = "patron-be.save";
const UNREADABLE_SAVE_KEY = "patron-be.save.unreadable";

export interface KeyValueStore {
  readonly get: (key: string) => Promise<string | null>;
  readonly set: (key: string, value: string) => Promise<void>;
}

const preferencesStore: KeyValueStore = {
  get: async (key) => (await Preferences.get({ key })).value,
  set: (key, value) => Preferences.set({ key, value }),
};

const localStorageStore: KeyValueStore = {
  get: async (key) => localStorage.getItem(key),
  set: async (key, value) => localStorage.setItem(key, value),
};

export const defaultStore = (): KeyValueStore =>
  Capacitor.isNativePlatform() ? preferencesStore : localStorageStore;

export const DEFAULT_SETTINGS: AppSettings = {
  audio: { voiceVolume: 1, sfxVolume: 0.7, muted: false },
  hapticsEnabled: true,
  fastForwardDays: DEFAULT_FAST_FORWARD_DAYS,
  challengeStars: {},
};

export const createSaveFile = (settings: AppSettings, game: GameState | null): SaveFile => ({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  settings,
  game,
});

const isRecord = (value: unknown): value is RawSave =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Étape 3 vers 4 : règles sectorielles, quantités des contrats et jours d'intempéries. */
function addSectorOperations(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  const extend = (list: unknown, defaults: (item: RawSave) => RawSave): unknown =>
    Array.isArray(list) ? list.filter(isRecord).map((item) => ({ ...item, ...defaults(item) })) : [];
  const job = { quantities: { kilometres: 0, wasteTonnes: 0 }, dwellingAgeYears: null };
  return {
    ...save,
    game: {
      ...game,
      operations: {
        policies: { weatherUnemployment: false, presenceRegistration: false, exceedDrivingTime: false, fuelClause: false },
        permits: [],
        subcontracts: [],
        weatherUntil: null,
        fuelPrice: null,
      },
      employees: extend(game["employees"], () => ({ weatherDays: [] })),
      // Un devis déjà envoyé reçoit une chance moyenne : l'ancienne version ne la gardait pas.
      quotes: extend(game["quotes"], ({ status }) => ({ ...job, acceptance: status === "sent" ? 0.5 : null })),
      contracts: extend(game["contracts"], () => ({ ...job, depositInvoiced: 0, fuelPriceAtSignature: null })),
    },
  };
}

/** Étape 4 vers 5 : négociation, crédits, plans d'apurement, PRJ et suites différées. */
function addCreditAndCrisis(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  const extend = (key: string, defaults: (item: RawSave) => RawSave): unknown => {
    const list = game[key];
    return Array.isArray(list) ? list.filter(isRecord).map((item) => ({ ...item, ...defaults(item) })) : [];
  };
  const recordOf = (value: unknown): RawSave => (isRecord(value) ? value : {});
  const operations = recordOf(game["operations"]);
  // La clause carburant était une règle générale ; elle se choisit maintenant devis par devis.
  const { fuelClause: _fuelClause, ...policies } = recordOf(operations["policies"]);
  return {
    ...save,
    game: {
      ...game,
      company: { ...recordOf(game["company"]), bankruptcy: null },
      operations: { ...operations, policies, scheduledEvents: [], materialShock: null },
      finances: { ...recordOf(game["finances"]), overdraftInterest: 0, creditApplication: null, brokenPlans: [] },
      assets: extend("assets", () => ({ unavailableUntil: null })),
      quotes: extend("quotes", ({ paymentTermDays }) => ({
        requestedTermDays: paymentTermDays,
        counterTermDays: null,
        hasIndexation: false,
      })),
      // Avant, tous les contrats récurrents suivaient l'indexation.
      contracts: extend("contracts", ({ billing }) => ({ hasIndexation: billing === "monthly_recurring" })),
      invoices: extend("invoices", () => ({ lastReminderOn: null, adjustment: 0 })),
      liabilities: extend("liabilities", () => ({
        noticeSentOn: null,
        lateCharges: 0,
        interestUntil: null,
        planId: null,
        isFrozen: false,
      })),
    },
  };
}

/** Étape 5 vers 6 : prix de référence et reprises des contrats, encaissements mensuels. */
function addBalancing(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  const records = (key: string): readonly RawSave[] => {
    const list = game[key];
    return Array.isArray(list) ? list.filter(isRecord) : [];
  };
  const finances = isRecord(game["finances"]) ? game["finances"] : {};
  return {
    ...save,
    game: {
      ...game,
      finances: { ...finances, monthIncomeTax: 0 },
      contracts: records("contracts").map((contract) => ({ ...contract, priceRatio: 1, reworkHours: null })),
      // L'ancienne version ne gardait ni les paiements des clients à part, ni l'impôt du mois.
      monthlyMetrics: records("monthlyMetrics").map((month) => ({
        ...month,
        collectedRevenue: month["cashIn"],
        netResult: month["operatingResult"],
      })),
      events: records("events").map(migrateFixedAmounts),
    },
  };
}

/** Les choix encore ouverts portaient des montants fixes : ils gardent leur valeur. */
function migrateFixedAmounts(event: RawSave): RawSave {
  const scale = (effect: unknown): unknown =>
    isRecord(effect) && typeof effect["amount"] === "number"
      ? { ...effect, amount: { basis: "monthly_revenue", share: 0, min: effect["amount"], max: effect["amount"] } }
      : effect;
  const choices = Array.isArray(event["choices"]) ? event["choices"].filter(isRecord) : [];
  return {
    ...event,
    choices: choices.map((choice) => ({
      ...choice,
      effects: Array.isArray(choice["effects"]) ? choice["effects"].map(scale) : [],
    })),
  };
}

/** Étape 6 vers 7 : traits, énergie, patrimoine privé, rival, objectifs et réglage de l'avance rapide. */
function addLife(save: RawSave): RawSave {
  const settings = isRecord(save["settings"]) ? { fastForwardDays: DEFAULT_FAST_FORWARD_DAYS, ...save["settings"] } : save["settings"];
  const { game } = save;
  if (!isRecord(game)) return { ...save, settings };
  const today = String(game["currentDate"]);
  const life = createLife(Number(game["rngState"]) || 0, game["company"] as Company, today, Number(game["nextId"]) || 1);
  const dice = createDice(life.rngState);
  const employees = Array.isArray(game["employees"]) ? game["employees"].filter(isRecord) : [];
  const enriched = employees.map((employee) => ({
    ...employee,
    morale: STARTING_MORALE,
    traits: drawTraits(dice),
    monthlyPerk: 0,
    wageAdvance: 0,
  }));
  return { ...save, settings, game: { ...game, employees: enriched, life: { ...life, rngState: dice.state() } } };
}

/** Étape 7 vers 8 : le nettoyage reçoit son module ; les autres secteurs ne changent pas. */
function addCleaning(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  const state = { ...game, cleaning: null } as unknown as GameState;
  const { cleaning: deep, jointCommittee } = sectors.cleaning;
  if (state.company.sectorId !== "cleaning" || deep === undefined) return { ...save, game: state as unknown as RawSave };
  const start = belgianLaw.cleaning.yearEndReferenceStart.value;
  const adopted = adoptCleaning(state, deep, jointCommittee.weeklyHours * WEEKS_PER_MONTH, start);
  return { ...save, game: adopted as unknown as RawSave };
}

/** Étape 8 vers 9 : niveaux, talents, classement et négociation, d'après le parcours déjà accompli. */
function addProgress(save: RawSave): RawSave {
  const { game } = save;
  return isRecord(game) ? { ...save, game: adoptProgress(game as unknown as GameState) as unknown as RawSave } : save;
}

/** Étape 9 vers 11 : défis et étoiles. */
function addChallenges(save: RawSave): RawSave {
  const settings = isRecord(save["settings"]) ? { challengeStars: {}, ...save["settings"] } : save["settings"];
  const { game } = save;
  if (!isRecord(game) || !isRecord(game["progress"])) return { ...save, settings };
  return { ...save, settings, game: { ...game, progress: { ...game["progress"], challenge: null } } };
}

/** Étape 11 vers 13 : grands chantiers. */
function addProjects(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  const { rngState, company, currentDate } = game as unknown as GameState;
  return { ...save, game: { ...game, projects: createProjects(rngState, company.foundedOn, currentDate) } };
}

/** 0.13.0 vers 0.14.0 : candidats et attentions pour l'équipe. */
function addPeople(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  return { ...save, game: { ...game, people: createPeople(Number(game["rngState"]) || 0) } };
}

/** 0.14.0 vers 0.15.0 : publicité, avis et anciens clients. */
function addClientele(save: RawSave): RawSave {
  const { game } = save;
  if (!isRecord(game)) return save;
  const { rngState, contracts } = game as unknown as GameState;
  return { ...save, game: { ...game, clientele: createClientele(rngState, contracts) } };
}

/** 0.15.0 vers 0.16.0 : aménagements des locaux. */
function addWorkplace(save: RawSave): RawSave {
  const { game } = save;
  return isRecord(game) ? { ...save, game: { ...game, workplace: createWorkplace() } } : save;
}

/** Applique les migrations une version à la fois. Lève une erreur si la sauvegarde est inutilisable. */
export function migrateSave(
  raw: unknown,
  targetVersion: number = CURRENT_SCHEMA_VERSION,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
): RawSave {
  if (!isRecord(raw) || !Number.isInteger(raw["schemaVersion"])) throw new Error("Sauvegarde illisible");
  let save = raw;
  let version = raw["schemaVersion"] as number;
  if (version > targetVersion) throw new Error(`Sauvegarde créée par une version plus récente (${version})`);
  for (; version < targetVersion; version += 1) {
    const migrate = migrations[version];
    if (migrate === undefined) throw new Error(`Migration manquante depuis la version ${version}`);
    save = { ...migrate(save), schemaVersion: version + 1 };
  }
  if (!isRecord(save["settings"]) || !(save["game"] === null || isRecord(save["game"]))) {
    throw new Error("Sauvegarde incomplète");
  }
  return save;
}

export type LoadResult =
  | { readonly status: "loaded"; readonly save: SaveFile }
  | { readonly status: "empty" }
  /** La sauvegarde d'origine a été mise de côté, elle n'est pas perdue. */
  | { readonly status: "unreadable"; readonly reason: string };

export async function loadSave(store: KeyValueStore = defaultStore()): Promise<LoadResult> {
  const text = await store.get(SAVE_KEY);
  if (text === null) return { status: "empty" };
  try {
    return { status: "loaded", save: migrateSave(JSON.parse(text)) as unknown as SaveFile };
  } catch (error) {
    await store.set(UNREADABLE_SAVE_KEY, text);
    return { status: "unreadable", reason: error instanceof Error ? error.message : String(error) };
  }
}

export const writeSave = (save: SaveFile, store: KeyValueStore = defaultStore()): Promise<void> =>
  store.set(SAVE_KEY, JSON.stringify(save));

export interface Autosave {
  /** À appeler à chaque changement ; les écritures rapprochées sont regroupées. */
  readonly schedule: (save: SaveFile) => void;
  /** Écrit tout de suite. À appeler quand l'application passe en arrière-plan ou se ferme. */
  readonly flush: () => Promise<void>;
}

export function createAutosave(
  onError: (error: unknown) => void,
  store: KeyValueStore = defaultStore(),
  delayMs = 500,
): Autosave {
  let pending: SaveFile | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Les écritures se suivent : une ancienne ne peut pas finir après une plus récente.
  let queue: Promise<void> = Promise.resolve();

  const flush = (): Promise<void> => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const save = pending;
    pending = null;
    if (save !== null) queue = queue.then(() => writeSave(save, store)).catch(onError);
    return queue;
  };

  return {
    schedule: (save) => {
      pending = save;
      timer ??= setTimeout(() => void flush(), delayMs);
    },
    flush,
  };
}
