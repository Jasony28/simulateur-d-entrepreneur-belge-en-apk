/** Metteur en scène : choisit quand une histoire survient, laquelle, et avec qui. */
import type { Employee, GameState, StoryGroup, StoryTemplate } from "../types/game";
import { daysBetween, isBusinessDay, monthOf } from "./calendar";
import { workload } from "./contracts";
import { raiseTemplateEvent } from "./eventTemplates";
import { possibleTargets, type Target } from "./events";
import { changeEnergy, dailyEnergyChange, isBurntOut, isExhausted, updateLife } from "./life";
import { isInCrisis } from "./pacing";
import { createDice, type Dice } from "./random";
import { isAtWork, wageCategoryOf } from "./staffing";
import type { EngineConfig } from "./state";
import { departureRisk, reviewTeam } from "./team";

/** Jours sans nouvelle histoire après une autre. Jamais deux dans la même semaine. */
const STORY_SPACING = { calm: 7, crisis: 28 };
const DAILY_PROBABILITY = 0.12;
const SLIP_PROBABILITY = 0.05;
const GROUP_WEIGHTS: Readonly<Record<Exclude<StoryGroup, "slip">, number>> = { dilemma: 0.45, drama: 0.3, good_news: 0.25 };

const storyEvents = (state: GameState, stories: readonly StoryTemplate[]) => {
  const ids = new Set(stories.filter(({ story }) => story !== null).map(({ id }) => id));
  return state.events.filter(({ templateId }) => templateId !== null && ids.has(templateId));
};

const isSeasonal = ({ story }: StoryTemplate, month: number): boolean =>
  story !== null && (story.months.length === 0 || story.months.includes(month));

function pickWeighted<T>(dice: Dice, items: readonly T[], weightOf: (item: T) => number): T | undefined {
  let remaining = dice.roll() * items.reduce((total, item) => total + weightOf(item), 0);
  return items.find((item) => (remaining -= weightOf(item)) < 0);
}

/** Un travailleur mécontent ou peu attaché est plus souvent approché ; un fidèle l'est rarement. */
const targetWeight = (state: GameState, template: StoryTemplate, target: Target): number => {
  const employee = state.employees.find(({ id }) => id === target.id);
  return employee !== undefined && template.id === "rival_offer" ? departureRisk(employee) : 1;
};

/** Un jour ouvrable, parfois une histoire. Un contrôle ou une crise du jour passe avant elle. */
export function rollStories(state: GameState, config: EngineConfig): GameState {
  const { currentDate } = state;
  const { stories } = config.sector;
  if (stories.length === 0 || !isBusinessDay(currentDate, config.law)) return state;
  const dice = createDice(state.life.rngState);
  const roll = dice.roll();
  const rolled = (): GameState => updateLife(state, { rngState: dice.state() });
  if (state.events.some(({ severity, raisedOn }) => severity === "critical" && raisedOn === currentDate)) return rolled();

  const past = storyEvents(state, stories);
  const age = (raisedOn: string): number => daysBetween(raisedOn, currentDate);
  const isReady = (template: StoryTemplate): boolean =>
    isSeasonal(template, monthOf(currentDate)) &&
    !past.some(({ templateId, raisedOn }) => templateId === template.id && age(raisedOn) < template.cooldownDays);

  const isSlip = isExhausted(state) && roll < SLIP_PROBABILITY;
  const spacing = isInCrisis(state) ? STORY_SPACING.crisis : STORY_SPACING.calm;
  if (!isSlip && (roll >= DAILY_PROBABILITY || past.some(({ raisedOn }) => age(raisedOn) < spacing))) return rolled();

  const candidates = stories.filter(isReady).flatMap((template) => {
    const targets = template.requires === null ? [null] : possibleTargets(state, template.requires, config);
    return targets.length === 0 ? [] : [{ template, targets }];
  });
  const inGroup = (group: StoryGroup) => candidates.filter(({ template }) => template.story?.group === group);
  const groups = (Object.keys(GROUP_WEIGHTS) as (keyof typeof GROUP_WEIGHTS)[]).filter((group) => inGroup(group).length > 0);
  const group = isSlip ? "slip" : pickWeighted(dice, groups, (item) => GROUP_WEIGHTS[item]);
  const chosen = group === undefined ? undefined : pickWeighted(dice, inGroup(group), ({ template }) => template.story?.weight ?? 0);
  if (chosen === undefined) return rolled();
  const target = pickWeighted<Target | null>(dice, chosen.targets, (item) => (item === null ? 1 : targetWeight(state, chosen.template, item)));
  return raiseTemplateEvent(rolled(), chosen.template.id, target?.id || null, target?.name ?? "", config);
}

/** Fatigue ou repos du dirigeant, puis moral de l'équipe en fin de mois. */
export function livePeople(state: GameState, config: EngineConfig): GameState {
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(state, config);
  const ratio = weeklyCapacityHours > 0 ? weeklyCommittedHours / weeklyCapacityHours : weeklyCommittedHours > 0 ? 2 : 0;
  const isLeader = (employee: Employee): boolean =>
    isAtWork(employee, state.currentDate) && (wageCategoryOf(employee, config)?.teamBonus ?? 0) > 0;
  const lived = changeEnergy(state, dailyEnergyChange(state, ratio, state.employees.some(isLeader), config));
  const stopped = isBurntOut(lived) ? raiseTemplateEvent(lived, "burnout", null, "", config) : lived;
  return reviewTeam(stopped, ratio > 1.1, config);
}
