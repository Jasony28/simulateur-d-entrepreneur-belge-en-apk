/** Énergie du dirigeant, élans temporaires, rival et fil local. */
import { news, rivals } from "../data/life";
import type { Boost, BoostKind, Company, GameState, IsoDate, Life, NewsTemplate, Rate, Rival } from "../types/game";
import { lifestyle } from "../data/life";
import { ownerRoleEnergy } from "./cleaning/workforce";
import { addDays, daysBetween, isBusinessDay, isMonthEnd, monthOf } from "./calendar";
import { toCents } from "./money";
import { fittingValue } from "./fittings";
import { isInCrisis } from "./pacing";
import { createDice } from "./random";
import type { EngineConfig } from "./state";
import { talentValue } from "./talents";

const STARTING_ENERGY = 80;
/** En dessous, le dirigeant négocie moins bien et commet des oublis. */
export const EXHAUSTION_ENERGY = 30;
const BURNOUT_ENERGY = 8;
export const ZEN_ENERGY = 70;

// Réglages d'équilibrage de l'énergie, en points par jour.
const WORKDAY_DRAIN = 0.8;
const CRISIS_DRAIN = 0.5;
const MAX_OVERLOAD_DRAIN = 1.5;
const TEAM_LEADER_RELIEF = 0.25;
/** Part de la fatigue récupérée par jour de repos. */
const REST_RECOVERY = 0.06;
const COMFORTABLE_CAR_FACTOR = 0.8;
const CUSHION_CRISIS_FACTOR = 0.5;

const NEWS_LIMIT = 12;
const NEWS_REPEAT_DAYS = 150;
const NEWS_PROBABILITY = 0.35;

export const updateLife = (state: GameState, changes: Partial<Life>): GameState => ({
  ...state,
  life: { ...state.life, ...changes },
});

const clampScore = (value: number): number => Math.min(100, Math.max(0, Math.round(value * 100) / 100));

export const changeEnergy = (state: GameState, delta: number): GameState =>
  updateLife(state, { energy: clampScore(state.life.energy + delta) });

export const isExhausted = ({ life }: GameState): boolean => life.energy < EXHAUSTION_ENERGY;

export const isOwnerOff = ({ life }: GameState, date: IsoDate): boolean => life.offUntil !== null && life.offUntil >= date;

export const restOwner = (state: GameState, days: number, energy: number): GameState =>
  updateLife(changeEnergy(state, energy), { offUntil: addDays(state.currentDate, days) });

/** Vie de départ : nouvelle partie, ou partie commencée avec une ancienne version. */
export function createLife(seed: number, company: Pick<Company, "sectorId" | "region">, today: IsoDate, eventCursor: number): Life {
  // Décalage : la suite des histoires ne doit pas répéter celle de l'économie.
  const dice = createDice((seed ^ 0x5bd1e995) >>> 0);
  const rival: Rival = {
    name: dice.pick(rivals.names[company.sectorId][company.region]) ?? "",
    boss: dice.pick(rivals.bosses) ?? "",
    form: dice.integer({ min: 45, max: 65 }),
    reputation: dice.integer({ min: 50, max: 62 }),
  };
  return {
    rngState: dice.state(),
    energy: STARTING_ENERGY,
    offUntil: null,
    boosts: [],
    concealed: 0,
    personal: {
      savings: toCents(lifestyle.startingSavings),
      cushion: 0,
      undeclaredCash: 0,
      ownedItemIds: [],
      lastBoughtOn: {},
      movements: [],
      grossDividends: 0,
      injected: 0,
    },
    rival,
    news: [],
    goals: [],
    completedGoals: {},
    badges: [],
    stats: {
      signed: 0,
      recurringSigned: 0,
      missions: 0,
      collected: 0,
      vatOnTime: 0,
      winters: 0,
      vatCleanSince: today,
      zenSince: null,
    },
    eventCursor,
  };
}

// ---------------------------------------------------------------------------
// Élans temporaires
// ---------------------------------------------------------------------------

/** Multiplicateur des élans en cours ; 1 sans élan. */
export const boostFactor = ({ life, currentDate, progress, workplace }: GameState, kind: BoostKind): number =>
  Math.max(
    0.2,
    1 + life.boosts.filter((boost) => boost.kind === kind && boost.until >= currentDate).reduce((total, { rate }) => total + rate, 0) +
      (kind === "materials" ? 0 : talentValue({ progress }, kind) + fittingValue({ workplace }, kind)),
  );

/** Un élan du même nom remplace le précédent : ils ne s'empilent pas. */
export function addBoost(state: GameState, kind: BoostKind, rate: Rate, days: number, label: string): GameState {
  const boost: Boost = { kind, rate, until: addDays(state.currentDate, days), label };
  const others = state.life.boosts.filter((existing) => existing.label !== label && existing.until >= state.currentDate);
  return updateLife(state, { boosts: [...others, boost] });
}

export const endBoost = (state: GameState, label: string): GameState =>
  updateLife(state, { boosts: state.life.boosts.filter((boost) => boost.label !== label) });

// ---------------------------------------------------------------------------
// Journée
// ---------------------------------------------------------------------------

/** Ce que la journée coûte ou rend au dirigeant. `loadRatio` : heures vendues par heure disponible. */
export function dailyEnergyChange(state: GameState, loadRatio: number, hasTeamLeader: boolean, config: EngineConfig): number {
  const { life, currentDate } = state;
  if (!isBusinessDay(currentDate, config.law) || isOwnerOff(state, currentDate)) return (100 - life.energy) * REST_RECOVERY;
  const crisis = isInCrisis(state) ? CRISIS_DRAIN * (life.personal.cushion > 0 ? CUSHION_CRISIS_FACTOR : 1) * (1 - talentValue(state, "crisis_calm")) : 0;
  const overload = Math.min(MAX_OVERLOAD_DRAIN, Math.max(0, loadRatio - 1) * 2);
  const work = Math.max(0, WORKDAY_DRAIN + overload - (hasTeamLeader ? TEAM_LEADER_RELIEF : 0) - talentValue(state, "stamina"));
  return -(work + crisis) * (life.personal.ownedItemIds.includes("car") ? COMFORTABLE_CAR_FACTOR : 1) + ownerRoleEnergy(state, config);
}

export const isBurntOut = (state: GameState): boolean =>
  state.life.energy < BURNOUT_ENERGY && !isOwnerOff(state, state.currentDate);

/** Le rival suit sa propre route : une forme qui varie, une réputation qui la suit. */
export function moveRival(state: GameState): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const { rival } = state.life;
  const dice = createDice(state.life.rngState);
  // Rappel vers 55 : une entreprise ordinaire ne reste ni au sommet ni au fond.
  const form = clampScore(rival.form + (55 - rival.form) * 0.1 + dice.between({ min: -9, max: 9 }));
  const reputation = clampScore(rival.reputation + (form - rival.reputation) * 0.12);
  return updateLife(state, { rngState: dice.state(), rival: { ...rival, form, reputation } });
}

export const changeRivalForm = (state: GameState, delta: number): GameState =>
  updateLife(state, { rival: { ...state.life.rival, form: clampScore(state.life.rival.form + delta) } });

const RIVAL_UP = 65;
const RIVAL_DOWN = 42;

function isPublishable(state: GameState, item: NewsTemplate): boolean {
  const { currentDate, weather, company, life } = state;
  const { form } = life.rival;
  const matches = <T>(list: readonly T[], value: T): boolean => list.length === 0 || list.includes(value);
  return (
    matches(item.sectors, company.sectorId) &&
    matches(item.regions, company.region) &&
    matches(item.months, monthOf(currentDate)) &&
    matches(item.weathers, weather) &&
    (item.trigger === null || (item.trigger === "rival_up" ? form >= RIVAL_UP : form <= RIVAL_DOWN)) &&
    !life.news.some(({ id, on }) => id === item.id && daysBetween(on, currentDate) < NEWS_REPEAT_DAYS)
  );
}

/** Fil local : une brève de temps en temps, sans effet sur les comptes. */
export function publishNews(state: GameState): GameState {
  const { life, currentDate } = state;
  const dice = createDice(life.rngState);
  const isDue = dice.roll() < NEWS_PROBABILITY || life.news.length === 0;
  const candidates = isDue ? news.filter((item) => isPublishable(state, item)) : [];
  // Une brève liée au temps qu'il fait n'attend pas son tour.
  const topical = candidates.filter(({ weathers }) => weathers.length > 0);
  const picked = dice.pick(topical.length > 0 ? topical : candidates);
  if (picked === undefined) return updateLife(state, { rngState: dice.state() });
  const named = (text: string): string => text.replaceAll("{rival}", life.rival.name);
  const item = { id: picked.id, headline: named(picked.headline), body: named(picked.body), on: currentDate };
  return updateLife(state, { rngState: dice.state(), news: [...life.news, item].slice(-NEWS_LIMIT) });
}
