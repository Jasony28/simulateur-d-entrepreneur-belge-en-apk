/** Niveaux, choix des talents, classement local et bulletin de fin de mois. */
import { progressConfig, talents } from "../data/progress";
import type { Company, GameState, MonthlyMetrics } from "../types/game";
import type { Bulletin, LeagueCompany, MonthVerdict, Progress } from "../types/progress";
import { isMonthEnd, monthOf } from "./calendar";
import { addQualifiedOpportunity } from "./contracts";
import { sumCents, toCents } from "./money";
import { createDice, type Dice } from "./random";
import { changeReputation, type EngineConfig } from "./state";
import { talentValue } from "./talents";
import { changeMorale } from "./team";

const TALENTS_PER_OFFER = 3;
/** Une ancienne partie déjà avancée ne reçoit pas tous ses talents d'un coup. */
const MAX_ADOPTED_TALENTS = 3;
const AVERAGE_FORM = 55;
/** Les concurrents restent proches de leur taille de départ. */
const LEAGUE_BOUNDS = { min: 0.6, max: 1.6 };
/** Résultat rapporté au chiffre du mois. */
const VERDICT_MARGINS = { great: 0.2, good: 0.05, flat: -0.05 };
const RANKED_MONTHS = 3;

const { levels, points, league, comments, reputationCap } = progressConfig;

export const updateProgress = (state: GameState, changes: Partial<Progress>): GameState => ({
  ...state,
  progress: { ...state.progress, ...changes },
});

export const createProgress = (seed: number, { sectorId }: Pick<Company, "sectorId">): Progress => ({
  rngState: (seed ^ 0x2545f491) >>> 0,
  level: 0,
  talentIds: [],
  pendingTalents: 0,
  offeredTalentIds: [],
  league: league.companies.map(({ name, revenue }) => ({ name, revenue: toCents(revenue * league.scale[sectorId]) })),
  bulletin: null,
  call: null,
  calledQuoteIds: [],
  challenge: null,
});

/** Points d'expérience : ils ne font que monter. */
export function experience({ life, monthlyMetrics, company }: GameState): number {
  const goalsDone = Object.values(life.completedGoals).reduce((total, count) => total + count, 0);
  const revenue = sumCents(monthlyMetrics.map(({ invoicedRevenue }) => invoicedRevenue)) / 100;
  return (
    life.stats.signed * points.signed +
    life.stats.missions * points.mission +
    goalsDone * points.goal +
    life.badges.length * points.badge +
    // Un chantier pèse plus lourd qu'un nettoyage : le chiffre compte selon le métier.
    Math.floor(Math.max(0, revenue) / (points.revenuePerPoint * league.scale[company.sectorId]))
  );
}

const levelFor = (earned: number): number => Math.max(0, levels.filter((level) => level.experience <= earned).length - 1);

export interface LevelView {
  /** À partir de 1, comme affiché. */
  readonly number: number;
  readonly title: string;
  readonly experience: number;
  /** null au dernier niveau. */
  readonly nextAt: number | null;
  /** Avancement vers le niveau suivant, entre 0 et 1. */
  readonly share: number;
}

export function levelView(state: GameState): LevelView {
  const { level } = state.progress;
  const earned = experience(state);
  const floor = levels[level]?.experience ?? 0;
  const nextAt = levels[level + 1]?.experience ?? null;
  return {
    number: level + 1,
    title: levels[level]?.title ?? "",
    experience: earned,
    nextAt,
    share: nextAt === null ? 1 : Math.min(1, Math.max(0, (earned - floor) / (nextAt - floor))),
  };
}

const STAGE_HEADCOUNTS = [1, 4, 8] as const;

/** Taille des locaux, de 0 (chez soi) à 3 (siège), d'après l'équipe et l'achat d'un bâtiment. */
export function companyStage({ employees, life }: GameState): number {
  const byTeam = STAGE_HEADCOUNTS.filter((needed) => employees.length >= needed).length;
  return life.personal.ownedItemIds.includes("premises") ? Math.max(2, byTeam) : byTeam;
}

// ---------------------------------------------------------------------------
// Talents
// ---------------------------------------------------------------------------

function drawTalents(dice: Dice, ownedIds: readonly string[]): readonly string[] {
  const left = talents.map(({ id }) => id).filter((id) => !ownedIds.includes(id));
  const drawn: string[] = [];
  while (drawn.length < TALENTS_PER_OFFER && drawn.length < left.length) {
    const id = dice.pick(left.filter((item) => !drawn.includes(item)));
    if (id !== undefined) drawn.push(id);
  }
  return drawn;
}

/** Prépare la prochaine proposition s'il reste un talent à choisir. */
function offerTalents(state: GameState): GameState {
  const { pendingTalents, offeredTalentIds, talentIds, rngState } = state.progress;
  if (pendingTalents === 0 || offeredTalentIds.length > 0) return state;
  const dice = createDice(rngState);
  const offered = drawTalents(dice, talentIds);
  return updateProgress(state, {
    rngState: dice.state(),
    offeredTalentIds: offered,
    pendingTalents: offered.length === 0 ? 0 : pendingTalents,
  });
}

/** Action du joueur : garde un des talents proposés, pour toute la partie. */
export function chooseTalent(state: GameState, talentId: string): GameState {
  const { offeredTalentIds, talentIds, pendingTalents } = state.progress;
  if (!offeredTalentIds.includes(talentId)) return state;
  return offerTalents(
    updateProgress(state, { talentIds: [...talentIds, talentId], offeredTalentIds: [], pendingTalents: pendingTalents - 1 }),
  );
}

/** Fait monter l'entreprise si ses points le permettent ; un talent à choisir par niveau. */
function levelUp(state: GameState, maxTalents = Infinity): GameState {
  const { level, pendingTalents } = state.progress;
  const reached = Math.max(level, levelFor(experience(state)));
  if (reached === level) return state;
  return offerTalents(
    updateProgress(state, { level: reached, pendingTalents: pendingTalents + Math.min(maxTalents, reached - level) }),
  );
}

/** Donne une progression à une partie commencée avec une ancienne version. */
export const adoptProgress = (state: GameState): GameState =>
  levelUp({ ...state, progress: createProgress(state.rngState, state.company) }, MAX_ADOPTED_TALENTS);

// ---------------------------------------------------------------------------
// Classement et bulletin
// ---------------------------------------------------------------------------

export interface LeagueRow extends LeagueCompany {
  readonly rank: number;
  readonly isOwn: boolean;
  readonly isRival: boolean;
}

const averageRevenue = (metrics: readonly MonthlyMetrics[]): number => {
  const recent = metrics.slice(-RANKED_MONTHS);
  return recent.length === 0 ? 0 : Math.round(sumCents(recent.map(({ invoicedRevenue }) => invoicedRevenue)) / recent.length);
};

/** Entreprises de la zone, de la plus grande à la plus petite, d'après leur chiffre mensuel récent. */
export function leagueTable(state: GameState): readonly LeagueRow[] {
  const { life, company, progress, monthlyMetrics } = state;
  const rivalRevenue = toCents(league.rivalRevenue * league.scale[company.sectorId] * (life.rival.form / AVERAGE_FORM) ** 1.5);
  const rows = [
    ...progress.league.map((row) => ({ ...row, isOwn: false, isRival: false })),
    { name: life.rival.name, revenue: rivalRevenue, isOwn: false, isRival: true },
    { name: company.name, revenue: averageRevenue(monthlyMetrics), isOwn: true, isRival: false },
  ];
  return rows.sort((a, b) => b.revenue - a.revenue).map((row, index) => ({ ...row, rank: index + 1 }));
}

export const ownRank = (state: GameState): number => leagueTable(state).find(({ isOwn }) => isOwn)?.rank ?? 0;

function driftLeague(state: GameState): GameState {
  const dice = createDice(state.progress.rngState);
  const scale = league.scale[state.company.sectorId];
  const moved = state.progress.league.map((row): LeagueCompany => {
    const base = toCents((league.companies.find(({ name }) => name === row.name)?.revenue ?? 0) * scale);
    const next = Math.round(row.revenue * dice.between(league.drift));
    return { ...row, revenue: Math.min(base * LEAGUE_BOUNDS.max, Math.max(base * LEAGUE_BOUNDS.min, next)) };
  });
  return updateProgress(state, { league: moved, rngState: dice.state() });
}

function verdictOf({ invoicedRevenue, operatingResult }: MonthlyMetrics): MonthVerdict {
  const margin = operatingResult / Math.max(1, invoicedRevenue);
  if (operatingResult > 0 && margin >= VERDICT_MARGINS.great) return "great";
  if (margin >= VERDICT_MARGINS.good) return "good";
  return margin >= VERDICT_MARGINS.flat ? "flat" : "bad";
}

function publishBulletin(state: GameState, previousRank: number | null): GameState {
  const month = state.monthlyMetrics.at(-1);
  if (month === undefined) return state;
  const earlier = state.monthlyMetrics.slice(0, -1);
  const dice = createDice(state.progress.rngState);
  const verdict = verdictOf(month);
  const bulletin: Bulletin = {
    month: month.month,
    revenue: month.invoicedRevenue,
    previousRevenue: earlier.at(-1)?.invoicedRevenue ?? null,
    result: month.operatingResult,
    verdict,
    comment: dice.pick(comments[verdict]) ?? "",
    isRecord: earlier.length > 0 && earlier.every(({ invoicedRevenue }) => invoicedRevenue < month.invoicedRevenue),
    rank: ownRank(state),
    previousRank,
  };
  return updateProgress(state, { bulletin, rngState: dice.state() });
}

/** Ce que les talents apportent en fin de mois. */
function applyMonthlyTalents(state: GameState, config: EngineConfig): GameState {
  const morale = talentValue(state, "monthly_morale");
  const reputation = talentValue(state, "monthly_reputation");
  const cheered = morale > 0 ? changeMorale(state, morale, null) : state;
  const known = reputation > 0 && cheered.company.reputation < reputationCap ? changeReputation(cheered, reputation) : cheered;
  const isQuarterEnd = monthOf(state.currentDate) % 3 === 0;
  return isQuarterEnd && talentValue(state, "quarterly_request") > 0 ? addQualifiedOpportunity(known, config) : known;
}

/** Chaque soir : niveau ; en fin de mois : concurrents, talents et bulletin. */
export function growCompany(state: GameState, config: EngineConfig): GameState {
  if (state.company.status === "bankrupt") return state;
  const grown = levelUp(state);
  if (!isMonthEnd(state.currentDate)) return grown;
  return publishBulletin(applyMonthlyTalents(driftLeague(grown), config), grown.progress.bulletin?.rank ?? null);
}
