/** Actions du joueur sur l'équipe : embauche, Dimona, licenciement. */
import type { Employee, GameState, IsoDate, JointCommitteeConfig, Rate, WageCategory } from "../types/game";
import {
  dimonaExposure,
  dismissalIndemnity,
  isEmployedOn,
  usualMonthlyCost,
  type DimonaExposure,
  type DismissalIndemnity,
  type UsualMonthlyCost,
} from "./belgianPayroll";
import { addDays, nextBusinessDay } from "./calendar";
import { seniorityStart } from "./cleaning/workforce";
import { toCents } from "./money";
import { createDice } from "./random";
import { drawTraits, STANDARD_SKILL, STARTING_MORALE } from "./team";
import { addAccruals, addLiability, recordExpense, refreshCashPosition, type EngineConfig } from "./state";

const DAYS_PER_WEEK = 7;

export interface HireOptions {
  readonly wageCategoryCode: string;
  readonly workShare: Rate;
  readonly fileDimona: boolean;
}

export const wageCategoryOf = (employee: Employee, { sector }: EngineConfig): WageCategory | undefined =>
  sector.jointCommittee.wageCategories.find(({ code }) => code === employee.wageCategoryCode);

/** Salaire d'embauche en centimes : le barème, plus ce que le marché exige. */
export const marketGross = ({ minimumGross }: WageCategory, { marketWagePremium }: JointCommitteeConfig): number =>
  Math.round(toCents(minimumGross) * (1 + marketWagePremium));

/** Travailleurs dont le contrat court encore, préavis et embauches à venir compris. */
export const currentStaff = (state: GameState): readonly Employee[] =>
  state.employees.filter(({ endsOn }) => endsOn === null || endsOn >= state.currentDate);

/** Le droit du 1er travailleur suit le poste ; les autres ne servent qu'une fois. */
function availableFirstHireRank(state: GameState, { law }: EngineConfig): number | null {
  const isTaken = (rank: number, quarters: number | null): boolean =>
    (quarters === null ? currentStaff(state) : state.employees).some(({ firstHireRank }) => firstHireRank === rank);
  const rule = law.employerContributions.firstHires.value.find(({ rank, quarters }) => !isTaken(rank, quarters));
  return rule?.rank ?? null;
}

/** `profile` : une personne choisie parmi les candidats ; sinon le hasard décide. */
export function buildEmployee(
  state: GameState,
  options: HireOptions,
  config: EngineConfig,
  profile: Partial<Pick<Employee, "name" | "skill" | "traits" | "grossRate">> = {},
): Employee | null {
  const { jointCommittee, market } = config.sector;
  const category = jointCommittee.wageCategories.find(({ code }) => code === options.wageCategoryCode);
  if (category === undefined || options.workShare < jointCommittee.minimumPartTimeShare || options.workShare > 1) {
    return null;
  }
  const usedNames = new Set(currentStaff(state).map(({ name }) => name));
  const freeNames = market.workerNames.filter((name) => !usedNames.has(name));
  const name = createDice(state.rngState).pick(freeNames.length > 0 ? freeNames : market.workerNames);
  return {
    id: `employee-${state.nextId}`,
    name: name ?? category.label,
    workerStatus: jointCommittee.workerStatus,
    wageCategoryCode: category.code,
    grossRate: Math.round(marketGross(category, jointCommittee) * state.wageIndexFactor),
    workShare: options.workShare,
    startsOn: nextBusinessDay(addDays(state.currentDate, 1), config.law),
    endsOn: null,
    dimonaFiledOn: options.fileDimona ? state.currentDate : null,
    firstHireRank: availableFirstHireRank(state, config),
    skill: STANDARD_SKILL,
    morale: STARTING_MORALE,
    traits: drawTraits(createDice(state.life.rngState)),
    monthlyPerk: 0,
    wageAdvance: 0,
    absence: null,
    weatherDays: [],
    holidayDaysLeft: Math.round(config.law.holidays.annualDaysFullTime.value * options.workShare),
    lastIndexedOn: null,
    ...profile,
  };
}

export interface HirePreview {
  readonly employee: Employee;
  readonly startsOn: IsoDate;
  readonly hourlyRate: number;
  readonly cost: UsualMonthlyCost;
  /** Ce que coûterait un contrôle si ce travailleur n'était pas déclaré. */
  readonly undeclaredRisk: DimonaExposure;
}

export function previewHire(state: GameState, options: HireOptions, config: EngineConfig): HirePreview | null {
  const employee = buildEmployee(state, options, config);
  if (employee === null) return null;
  return {
    startsOn: employee.startsOn,
    employee,
    hourlyRate: employee.grossRate,
    cost: usualMonthlyCost(employee, employee.startsOn, config.sector.jointCommittee, config.law),
    undeclaredRisk: dimonaExposure([{ ...employee, dimonaFiledOn: null }], employee.startsOn, config.law),
  };
}

export function hireEmployee(state: GameState, options: HireOptions, config: EngineConfig): GameState {
  const employee = buildEmployee(state, options, config);
  if (employee === null) return state;
  const dice = createDice(state.rngState);
  dice.roll();
  const lifeDice = createDice(state.life.rngState);
  drawTraits(lifeDice);
  return {
    ...state,
    life: { ...state.life, rngState: lifeDice.state() },
    rngState: dice.state(),
    nextId: state.nextId + 1,
    employees: [...state.employees, employee],
  };
}

/** Déclare un travailleur oublié. Après l'entrée en service, la déclaration est tardive. */
export const fileDimona = (state: GameState, employeeId: string): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employee.id === employeeId && employee.dimonaFiledOn === null
      ? { ...employee, dimonaFiledOn: state.currentDate }
      : employee,
  ),
});

export type DismissalMode = "notice" | "indemnity";

export interface DismissalPreview {
  readonly indemnity: DismissalIndemnity;
  readonly noticeEndsOn: IsoDate;
}

const findStaff = (state: GameState, employeeId: string): Employee | undefined =>
  currentStaff(state).find(({ id, endsOn }) => id === employeeId && endsOn === null);

export function previewDismissal(state: GameState, employeeId: string, config: EngineConfig): DismissalPreview | null {
  const employee = findStaff(state, employeeId);
  if (employee === undefined) return null;
  const indemnity = dismissalIndemnity({ ...employee, startsOn: seniorityStart(state, employee) }, state.currentDate, config.sector.jointCommittee, config.law);
  return { indemnity, noticeEndsOn: addDays(state.currentDate, indemnity.weeks * DAYS_PER_WEEK) };
}

/** Préavis presté, ou rupture immédiate contre une indemnité payée le jour même. */
export function dismissEmployee(
  state: GameState,
  employeeId: string,
  mode: DismissalMode,
  config: EngineConfig,
): GameState {
  const preview = previewDismissal(state, employeeId, config);
  const employee = findStaff(state, employeeId);
  if (preview === null || employee === undefined) return state;

  const endsOn = mode === "notice" ? preview.noticeEndsOn : state.currentDate;
  const ended: GameState = {
    ...state,
    employees: state.employees.map((existing) => (existing.id === employeeId ? { ...existing, endsOn } : existing)),
  };
  if (mode === "notice") return ended;
  const { net, withholdingTax, employeeSocialSecurity, employerSocialSecurity, employerCost } = preview.indemnity;
  const owed = addLiability(ended, "wages", `Indemnité de rupture ${employee.name}`, net, state.currentDate);
  const accrued = addAccruals(owed, {
    withholdingTax,
    socialSecurity: employeeSocialSecurity + employerSocialSecurity,
  });
  return refreshCashPosition(recordExpense(accrued, employerCost));
}

const isAbsentOn = ({ absence, weatherDays }: Employee, date: IsoDate): boolean =>
  weatherDays.includes(date) || (absence !== null && absence.from <= date && absence.until >= date);

/** En service et présent ce jour-là. */
export const isAtWork = (employee: Employee, date: IsoDate): boolean =>
  isEmployedOn(employee, date) && !isAbsentOn(employee, date);

/** Reprise obligatoire d'un travailleur lors d'un transfert de marché. */
export function takeOverEmployee(
  state: GameState,
  wageCategoryCode: string,
  workShare: Rate,
  config: EngineConfig,
): GameState {
  return hireEmployee(state, { wageCategoryCode, workShare, fileDimona: true }, config);
}
