/** Intempéries : arrêt du travail extérieur et chômage temporaire des ouvriers. */
import type { GameState, Weather } from "../types/game";
import { canUseWeatherUnemployment } from "./belgianPayroll";
import { addDays, daysBetween, isBusinessDay, monthOf } from "./calendar";
import { raiseTemplateEvent } from "./eventTemplates";
import { mechanicOf } from "./mechanics";
import { createDice } from "./random";
import { isAtWork } from "./staffing";
import { raiseEvent, type EngineConfig } from "./state";

const WINTER_MONTHS: readonly number[] = [12, 1, 2];
const WINTER_WEATHER: readonly Weather[] = ["frost", "snow", "rain"];
const MILD_WEATHER: readonly Weather[] = ["rain", "storm"];

export const isWeatherStopped = ({ weather }: GameState): boolean => weather !== "clear";

const hasOutdoorWork = (state: GameState, { sector }: EngineConfig): boolean =>
  state.contracts.some(
    ({ status, startsOn, serviceTemplateId }) =>
      (status === "planned" || status === "active") &&
      startsOn <= state.currentDate &&
      sector.services.some(({ id, isOutdoor }) => id === serviceTemplateId && isOutdoor),
  );

/** Tire la météo du jour, puis applique la règle choisie par le joueur pour son équipe. */
export function rollWeather(state: GameState, config: EngineConfig): GameState {
  const rule = mechanicOf(config.sector, "weather_stop");
  if (rule === undefined) return state;
  const { currentDate, operations } = state;
  if (operations.weatherUntil !== null && currentDate <= operations.weatherUntil) return stopTeam(state, config);

  const clear: GameState = { ...state, weather: "clear", operations: { ...operations, weatherUntil: null } };
  if (!isBusinessDay(currentDate, config.law)) return clear;
  const dice = createDice(state.rngState);
  const month = monthOf(currentDate);
  const isStarting = dice.roll() < (rule.dailyProbability[month - 1] ?? 0);
  if (!isStarting) return { ...clear, rngState: dice.state() };

  const weather = dice.pick(WINTER_MONTHS.includes(month) ? WINTER_WEATHER : MILD_WEATHER) ?? "rain";
  const weatherUntil = addDays(currentDate, dice.integer(rule.spellDays) - 1);
  const started: GameState = {
    ...clear,
    weather,
    rngState: dice.state(),
    operations: { ...operations, weatherUntil },
  };
  return stopTeam(announceStop(started, rule.eventTemplateId, config), config);
}

/** Demande une décision si l'équipe est encore payée à attendre ; sinon, simple information. */
function announceStop(state: GameState, eventTemplateId: string, config: EngineConfig): GameState {
  const { currentDate, operations, employees } = state;
  if (!hasOutdoorWork(state, config) || !employees.some((employee) => isAtWork(employee, currentDate))) return state;
  if (operations.policies.weatherUnemployment) {
    return raiseEvent(state, {
      kind: "weather_stop",
      severity: "warning",
      title: "Chantiers à l'arrêt",
      body: "Vos ouvriers sont en chômage temporaire intempéries jusqu'à l'amélioration.",
      relatedEntityId: null,
      voicemailTriggerId: "worker_weather_stop",
    });
  }
  const template = config.sector.events.find(({ id }) => id === eventTemplateId);
  const isRecent = state.events.some(
    ({ templateId, raisedOn }) =>
      templateId === eventTemplateId && daysBetween(raisedOn, currentDate) < (template?.cooldownDays ?? 0),
  );
  return isRecent ? state : raiseTemplateEvent(state, eventTemplateId, null, "", config);
}

function stopTeam(state: GameState, config: EngineConfig): GameState {
  const { currentDate, operations } = state;
  const isApplied =
    operations.policies.weatherUnemployment && isBusinessDay(currentDate, config.law) && hasOutdoorWork(state, config);
  if (!isApplied) return state;
  return {
    ...state,
    employees: state.employees.map((employee) =>
      isAtWork(employee, currentDate) && canUseWeatherUnemployment(employee, config.sector.jointCommittee)
        ? { ...employee, weatherDays: [...employee.weatherDays, currentDate] }
        : employee,
    ),
  };
}
