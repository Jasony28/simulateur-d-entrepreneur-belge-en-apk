/** Compteurs de carrière, objectifs actifs et badges. */
import { badges, goals } from "../data/life";
import type { ActiveGoal, CareerStats, GameState, GoalTemplate, Metric, SectorId } from "../types/game";
import { isEmployedOn } from "./belgianPayroll";
import { daysBetween, monthOf, yearOf } from "./calendar";
import { cleaningMetric } from "./cleaning";
import { applyEffects } from "./eventTemplates";
import { updateLife, ZEN_ENERGY } from "./life";
import { sumCents } from "./money";
import { raiseEvent, type EngineConfig } from "./state";
import { currentStaff } from "./staffing";
import { averageMorale } from "./team";

/** Métier à partir duquel une personne compte pour les badges d'équipe. */
const SKILLED = 70;
export const ACTIVE_GOALS = 3;
/** Un objectif hors d'atteinte laisse sa place. */
const GOAL_LIFETIME_DAYS = 200;
/** Un hiver compte s'il a été vécu en entier. */
const WINTER_START = "12-01";
const WINTER_END = "03-01";

/** Compteurs : l'objectif part de la valeur du jour. Les autres mesures sont des niveaux à atteindre. */
const COUNTERS: readonly Metric[] = ["signed", "recurring_signed", "missions", "collected", "vat_on_time", "winters", "profit_years", "public_contracts", "holiday_home_rotations"];

/** Liste vide = tous les secteurs. */
export const isForSector = (sectors: readonly SectorId[], { company }: Pick<GameState, "company">): boolean =>
  sectors.length === 0 || sectors.includes(company.sectorId);

const eventNumber = (id: string): number => Number(id.slice(id.lastIndexOf("-") + 1));

/** Compte ce qui s'est passé depuis la veille, actions du joueur comprises. */
export function trackCareer(state: GameState): GameState {
  const { life, currentDate, events, contracts, ledger, liabilities, company } = state;
  const { stats } = life;
  const signed = events.filter(({ id, kind }) => kind === "quote_signed" && eventNumber(id) >= life.eventCursor);
  const signedIds = new Set(signed.map(({ relatedEntityId }) => relatedEntityId));
  const vat = liabilities.filter(({ kind, amount }) => kind === "vat" && amount > 0);
  const paidInTime = vat.filter(
    ({ status, paidOn, dueOn, noticeSentOn, planId }) =>
      status === "paid" && paidOn === currentDate && paidOn <= dueOn && noticeSentOn === null && planId === null,
  );
  const isVatLate = vat.some(({ status }) => status === "overdue");
  const isWinterOver =
    currentDate.slice(5) === WINTER_END && company.foundedOn <= `${yearOf(currentDate) - 1}-${WINTER_START}`;
  const next: CareerStats = {
    signed: stats.signed + signed.length,
    recurringSigned:
      stats.recurringSigned +
      contracts.filter(({ id, billing }) => signedIds.has(id) && billing === "monthly_recurring").length,
    missions: stats.missions,
    collected: stats.collected + ledger.filter(({ date, category }) => date === currentDate && category === "customer_payment").length,
    vatOnTime: stats.vatOnTime + paidInTime.length,
    winters: stats.winters + (isWinterOver ? 1 : 0),
    vatCleanSince: isVatLate ? currentDate : stats.vatCleanSince,
    zenSince: life.energy >= ZEN_ENERGY ? (stats.zenSince ?? currentDate) : null,
  };
  return updateLife(state, { stats: next, eventCursor: state.nextId });
}

/** Une mission livrée et facturée. */
export const countMission = (state: GameState): GameState =>
  updateLife(state, { stats: { ...state.life.stats, missions: state.life.stats.missions + 1 } });

/** Valeur d'une mesure ; les montants sont en euros. */
export function metricValue(state: GameState, metric: Metric, config: EngineConfig): number {
  const { life, monthlyMetrics, finances, company, currentDate } = state;
  const { stats, personal } = life;
  switch (metric) {
    case "signed":
      return stats.signed;
    case "recurring_signed":
      return stats.recurringSigned;
    case "missions":
      return stats.missions;
    case "collected":
      return stats.collected;
    case "vat_on_time":
      return stats.vatOnTime;
    case "winters":
      return stats.winters;
    case "staff":
      return state.employees.filter((employee) => employee.dimonaFiledOn !== null && isEmployedOn(employee, currentDate)).length;
    case "recurring_running":
      return state.contracts.filter(({ billing, status }) => billing === "monthly_recurring" && status === "active").length;
    case "reputation":
      return company.reputation;
    case "morale":
      return Math.round(averageMorale(state));
    case "energy":
      return Math.floor(life.energy);
    case "monthly_revenue":
      return Math.round((monthlyMetrics.at(-1)?.invoicedRevenue ?? 0) / 100);
    case "total_revenue":
      return Math.round(sumCents(monthlyMetrics.map(({ invoicedRevenue }) => invoicedRevenue)) / 100);
    case "available_cash":
      return Math.round(finances.availableCash / 100);
    case "profit_streak": {
      const sinceLoss = [...monthlyMetrics].reverse().findIndex(({ operatingResult }) => operatingResult <= 0);
      return sinceLoss === -1 ? monthlyMetrics.length : sinceLoss;
    }
    case "profit_years":
      return finances.closedFiscalYears.filter(({ profitBeforeTax }) => profitBeforeTax > 0).length;
    case "dividends":
      return Math.round(personal.grossDividends / 100);
    case "rival_lead":
      return Math.floor(company.reputation - life.rival.reputation);
    case "vat_clean_days":
      // Sans aucune TVA payée, il n'y a rien à récompenser.
      return stats.vatOnTime === 0 ? 0 : daysBetween(stats.vatCleanSince, currentDate);
    case "zen_days":
      return stats.zenSince === null ? 0 : daysBetween(stats.zenSince, currentDate);
    case "premises":
      return personal.ownedItemIds.includes("premises") ? 1 : 0;
    case "skilled_staff":
      return currentStaff(state).filter(({ skill }) => skill >= SKILLED).length;
    case "running_ads":
      return state.clientele.ads.length;
    case "comebacks":
      return state.clientele.comebacks;
    case "fittings":
      return state.workplace.fittings.length;
    case "dog_pets":
      return state.workplace.dog?.pets ?? 0;
    case "projects_delivered":
      return state.projects.delivered.length;
    default:
      return cleaningMetric(state, metric, config);
  }
}

export interface GoalProgress {
  readonly goal: ActiveGoal;
  readonly template: GoalTemplate;
  readonly target: number;
  /** Entre 0 et `target`. */
  readonly value: number;
  readonly isReached: boolean;
}

const progressOf = (state: GameState, goal: ActiveGoal, template: GoalTemplate, config: EngineConfig): GoalProgress => {
  const value = metricValue(state, template.metric, config) - goal.baseline;
  // Un objectif qui revient est chaque fois plus ambitieux.
  const target = template.target * (1 + (state.life.completedGoals[template.id] ?? 0));
  return { goal, template, target, value: Math.min(target, Math.max(0, value)), isReached: value >= target };
};

export const goalProgress = (state: GameState, config: EngineConfig): readonly GoalProgress[] =>
  state.life.goals.flatMap((goal) => {
    const template = goals.find(({ id }) => id === goal.id);
    return template === undefined ? [] : [progressOf(state, goal, template, config)];
  });

const newGoal = (state: GameState, { id, metric }: GoalTemplate, config: EngineConfig): ActiveGoal => ({
  id,
  startedOn: state.currentDate,
  baseline: COUNTERS.includes(metric) ? metricValue(state, metric, config) : 0,
});

function isOffered(state: GameState, template: GoalTemplate, config: EngineConfig): boolean {
  const { company, life, currentDate } = state;
  const { id, sectors, months, legalForm, offeredFrom, metric, target, isRepeatable } = template;
  const timesDone = life.completedGoals[id] ?? 0;
  if (life.goals.some((goal) => goal.id === id) || (timesDone > 0 && !isRepeatable)) return false;
  if (sectors.length > 0 && !sectors.includes(company.sectorId)) return false;
  if (months.length > 0 && !months.includes(monthOf(currentDate))) return false;
  if (legalForm !== null && legalForm !== company.legalForm) return false;
  if (metric === "winters" && company.foundedOn > `${yearOf(currentDate) - (monthOf(currentDate) < 3 ? 1 : 0)}-${WINTER_START}`) return false;
  // Un dividende suppose un premier exercice clôturé en bénéfice.
  if (metric === "dividends" && metricValue(state, "profit_years", config) === 0) return false;
  const value = metricValue(state, metric, config);
  if (offeredFrom !== null && value < offeredFrom) return false;
  return COUNTERS.includes(metric) || value < target;
}

/** Garde trois objectifs : d'abord ceux jamais atteints, dans l'ordre du fichier. */
export function refillGoals(state: GameState, config: EngineConfig): GameState {
  let next = updateLife(state, {
    goals: state.life.goals.filter(({ startedOn }) => daysBetween(startedOn, state.currentDate) < GOAL_LIFETIME_DAYS),
  });
  const timesDone = ({ id }: GoalTemplate): number => state.life.completedGoals[id] ?? 0;
  const expired = new Set(state.life.goals.filter((goal) => !next.life.goals.includes(goal)).map(({ id }) => id));
  const offered = goals
    .filter((template) => !expired.has(template.id) && isOffered(next, template, config))
    .sort((a, b) => timesDone(a) - timesDone(b));
  for (const template of offered.slice(0, Math.max(0, ACTIVE_GOALS - next.life.goals.length))) {
    next = updateLife(next, { goals: [...next.life.goals, newGoal(next, template, config)] });
  }
  return next;
}

/** Chaque soir : objectifs atteints, badges gagnés, puis nouveaux objectifs. */
export function reviewCareer(state: GameState, config: EngineConfig): GameState {
  if (state.company.status === "bankrupt") return state;
  const rewarded = goalProgress(state, config)
    .filter(({ isReached }) => isReached)
    .reduce((current, { template }) => {
      const { life } = current;
      const done = updateLife(current, {
        goals: life.goals.filter(({ id }) => id !== template.id),
        completedGoals: { ...life.completedGoals, [template.id]: (life.completedGoals[template.id] ?? 0) + 1 },
      });
      const raised = raiseEvent(done, {
        kind: "goal_reached",
        severity: "info",
        title: `Objectif atteint : ${template.title}`,
        body: `${template.description}. C'est fait.${template.reward.some(({ kind }) => kind === "qualified_opportunity") ? " Une demande sérieuse arrive dans Contrats." : ""}`,
        relatedEntityId: null,
      });
      return applyEffects(raised, template.reward, null, config);
    }, state);

  const held = new Set(rewarded.life.badges.map(({ id }) => id));
  const decorated = badges
    .filter(({ id, metric, target, sectors }) => !held.has(id) && isForSector(sectors, state) && metricValue(rewarded, metric, config) >= target)
    .reduce(
      (current, { id, title, description }) =>
        raiseEvent(updateLife(current, { badges: [...current.life.badges, { id, earnedOn: current.currentDate }] }), {
          kind: "badge_earned",
          severity: "info",
          title: `Badge : ${title}`,
          body: `${description}.`,
          relatedEntityId: null,
        }),
      rewarded,
    );
  return refillGoals(decorated, config);
}
