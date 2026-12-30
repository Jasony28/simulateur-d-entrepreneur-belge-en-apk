/** Caractère et moral des travailleurs : effets discrets sur le rendement, les erreurs et les départs. */
import { fittingValue } from "./fittings";
import { traits } from "../data/life";
import type { Employee, GameState, Trait, TraitId } from "../types/game";
import { isEmployedOn } from "./belgianPayroll";
import { isMonthEnd } from "./calendar";
import { planningMorale } from "./cleaning/planning";
import { benefitMorale } from "./cleaning/workforce";
import { isExhausted, updateLife } from "./life";
import { isInCrisis } from "./pacing";
import { createDice, type Dice } from "./random";
import { buyOnCredit, raiseEvent, type EngineConfig } from "./state";

export const STARTING_MORALE = 55;
/** Moral habituel d'une équipe correctement traitée : il ne change pas le rendement. */
export const NEUTRAL_MORALE = 62;
/** Métier ordinaire : il ne change pas le rendement. */
export const STANDARD_SKILL = 50;
/** Écart de métier qui changerait le rendement de 100 %. */
const SKILL_PER_UNIT = 250;
const SECOND_TRAIT_SHARE = 0.35;
/** Écart de moral qui change le rendement de 10 %. */
const MORALE_PER_TENTH = 50;
const MONTHLY_MORALE_SHIFT = 0.25;
const OVERLOAD_MORALE = -12;
const CRISIS_MORALE = -6;
const PERK_MORALE = 6;
const DISCONTENT_MORALE = 25;
const MONTHLY_QUIT_PROBABILITY = 0.15;
const EXHAUSTED_ERROR_FACTOR = 1.4;

export const traitsOf = ({ traits: ids }: Pick<Employee, "traits">): readonly Trait[] =>
  traits.filter(({ id }) => ids.includes(id));

/** Un trait, parfois deux. */
export function drawTraits(dice: Dice): readonly TraitId[] {
  const first = dice.pick(traits)?.id;
  const second = dice.roll() < SECOND_TRAIT_SHARE ? dice.pick(traits)?.id : undefined;
  return [...new Set([first, second])].filter((id) => id !== undefined);
}

/** Rendement personnel ; 1 pour un travailleur ordinaire au moral normal. */
export const personalProductivity = (employee: Employee): number =>
  1 +
  traitsOf(employee).reduce((total, { productivity }) => total + productivity, 0) +
  (employee.morale - NEUTRAL_MORALE) / (MORALE_PER_TENTH * 10) +
  (employee.skill - STANDARD_SKILL) / SKILL_PER_UNIT;

/** Tentation d'accepter une offre ailleurs ; 1 = normale. */
export const departureRisk = (employee: Employee): number =>
  traitsOf(employee).reduce((total, { departure }) => total * departure, 1) *
  Math.max(0.3, 1 + (STARTING_MORALE - employee.morale) / 50);

const present = (state: GameState): readonly Employee[] =>
  state.employees.filter((employee) => isEmployedOn(employee, state.currentDate));

export const averageMorale = (state: GameState): number => {
  const team = present(state);
  return team.length === 0 ? 0 : team.reduce((total, { morale }) => total + morale, 0) / team.length;
};

/** Risque d'erreur de l'équipe et du dirigeant ; 1 = normal. */
export function errorFactor(state: GameState): number {
  const team = present(state).map((employee) => traitsOf(employee).reduce((total, { error }) => total * error, 1));
  const average = team.length === 0 ? 1 : team.reduce((total, value) => total + value, 0) / team.length;
  return average * (isExhausted(state) ? EXHAUSTED_ERROR_FACTOR : 1);
}

/** Demandes en plus grâce aux bons parleurs, sans cumul. */
export const teamDemand = (state: GameState): number =>
  1 + Math.max(0, ...present(state).map((employee) => traitsOf(employee).reduce((total, { demand }) => total + demand, 0)));

const clampMorale = (value: number): number => Math.min(100, Math.max(0, Math.round(value * 10) / 10));

/** `employeeId` null = toute l'équipe. */
export const changeMorale = (state: GameState, delta: number, employeeId: string | null): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employeeId === null || employee.id === employeeId ? { ...employee, morale: clampMorale(employee.morale + delta) } : employee,
  ),
});

/** Le dernier jour du mois : avantages facturés, moral qui évolue, démission possible d'une personne à bout. */
export function reviewTeam(state: GameState, isOverloaded: boolean, config: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  const team = present(state);
  const teamIds = new Set(team.map(({ id }) => id));
  const charged = team.reduce(
    (current, { name, monthlyPerk }) =>
      buyOnCredit(current, { label: `Avantage ${name}`, net: monthlyPerk, hasVat: true, dueOn: state.currentDate }, config.law),
    state,
  );
  const climate = (isOverloaded ? OVERLOAD_MORALE : 0) + (isInCrisis(state) ? CRISIS_MORALE : 0) + benefitMorale(state, config) + planningMorale(state, config) + fittingValue(state, "morale");
  const reviewed: GameState = {
    ...charged,
    employees: charged.employees.map((employee) => {
      if (!teamIds.has(employee.id)) return employee;
      const character = traitsOf(employee).reduce((total, { morale }) => total + morale, 0);
      const target = STARTING_MORALE + character + climate + (employee.monthlyPerk > 0 ? PERK_MORALE : 0);
      return { ...employee, morale: clampMorale(employee.morale + (target - employee.morale) * MONTHLY_MORALE_SHIFT) };
    }),
  };
  const dice = createDice(state.life.rngState);
  const unhappy = present(reviewed).filter(({ morale, endsOn }) => morale < DISCONTENT_MORALE && endsOn === null);
  const leaving = unhappy.find((employee) => dice.roll() < MONTHLY_QUIT_PROBABILITY * departureRisk(employee));
  const rolled = updateLife(reviewed, { rngState: dice.state() });
  if (leaving === undefined) return rolled;
  return raiseEvent(rolled, {
    kind: "team_drama",
    severity: "critical",
    title: "Une lettre sur votre bureau",
    body: `${leaving.name} n'en peut plus et cherche ailleurs. Une vraie discussion peut encore changer les choses.`,
    relatedEntityId: leaving.id,
    choices: [
      { id: "talk", label: "Écouter et améliorer les conditions", effects: [{ kind: "energy", delta: -6 }, { kind: "morale", delta: 22, scope: "target" }] },
      { id: "leave", label: "Accepter le départ, avec préavis", effects: [{ kind: "employee_resigns" }] },
    ],
  });
}
