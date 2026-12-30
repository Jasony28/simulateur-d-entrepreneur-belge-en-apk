/** Recrutement et soin de l'équipe : annonce, entretiens, salaire négocié, formations, attentions et demandes d'augmentation. */
import { recruitment } from "../data/recruitment";
import type { Cents, Employee, GameState, IsoDate, Rate, WageCategory } from "../types/game";
import type { Candidate, CareId, Eagerness, JobSearch, People, SearchChannel } from "../types/people";
import { isEmployedOn } from "./belgianPayroll";
import { vatOn } from "./belgianTax";
import { addDays, daysBetween, isMonthEnd, nextBusinessDay, yearMonthOf } from "./calendar";
import { changeEnergy } from "./life";
import { mechanicOf } from "./mechanics";
import { toCents } from "./money";
import { createDice, type Dice } from "./random";
import { buildEmployee, currentStaff, isAtWork, marketGross, wageCategoryOf } from "./staffing";
import { buyOnCredit, canAfford, raiseEvent, refreshCashPosition, type EngineConfig } from "./state";
import { changeMorale, drawTraits, STANDARD_SKILL } from "./team";

const CANDIDATE_VALIDITY_DAYS = 14;
const INTERVIEW_ENERGY = 4;
/** Un point de métier de plus se paie environ 0,3 % de plus. */
const SKILL_PER_WAGE = 330;
const ASK_NOISE = { min: -0.02, max: 0.05 };
const NEGOTIATED_CUT: Rate = 0.04;
const ACCEPTANCE: Readonly<Record<Eagerness, Rate>> = { high: 0.85, medium: 0.55, low: 0.2 };
/** Un candidat vexé s'en va une fois sur deux ; sinon il maintient son prix. */
const WALK_AWAY: Rate = 0.5;
/** Point de réputation au-dessus de 50 qui attire de meilleurs candidats. */
const REPUTATION_PER_SKILL = 8;
export const MAXIMUM_SKILL = 92;
const RAISE_REQUEST = { minimumServiceDays: 180, everyDays: 300, probability: 0.2, minimumGap: 0.02, maximum: 0.1 };

const { channels, names, pitches, care } = recruitment;

export const createPeople = (seed: number): People => ({
  // Décalage : les candidats ne répètent ni l'économie ni les histoires.
  rngState: (seed ^ 0x2c1b3c6d) >>> 0,
  search: null,
  candidates: [],
  courses: [],
  caredOn: {},
});

const updatePeople = (state: GameState, changes: Partial<People>): GameState => ({ ...state, people: { ...state.people, ...changes } });

const clampSkill = (value: number): number => Math.min(MAXIMUM_SKILL, Math.max(20, Math.round(value)));

export function skillLabel(skill: number): string {
  if (skill < 42) return "les bases";
  if (skill < 58) return "solide";
  return skill < 74 ? "avancé" : "expert";
}

// ---------------------------------------------------------------------------
// Annonce et candidats
// ---------------------------------------------------------------------------

export const channelOf = (id: SearchChannel) => channels.find((channel) => channel.id === id) ?? channels[0]!;

export function canStartSearch(state: GameState, channel: SearchChannel, config: EngineConfig): boolean {
  if (state.people.search !== null || state.company.status !== "active") return false;
  const net = toCents(channelOf(channel).cost);
  return net === 0 || canAfford(state, net + vatOn(net, "standard_21", config.law));
}

/** Action du joueur : publie une annonce. Les candidats précédents ne sont plus disponibles. */
export function startSearch(
  state: GameState,
  { wageCategoryCode, workShare, channel }: Omit<JobSearch, "answersOn">,
  config: EngineConfig,
): GameState {
  if (!canStartSearch(state, channel, config)) return state;
  const { cost, days } = channelOf(channel);
  const paid =
    cost === 0
      ? state
      : buyOnCredit(state, { label: "Bureau de sélection", net: toCents(cost), hasVat: true, dueOn: state.currentDate }, config.law);
  const answersOn = addDays(state.currentDate, days);
  return refreshCashPosition(updatePeople(paid, { search: { wageCategoryCode, workShare, channel, answersOn }, candidates: [] }));
}

const EAGERNESS: readonly Eagerness[] = ["high", "medium", "medium", "low"];

/** Barème de la fonction, prime de marché et indexation comprises : le salaire d'une personne ordinaire. */
const usualRate = (state: GameState, category: WageCategory, config: EngineConfig): Cents =>
  marketGross(category, config.sector.jointCommittee) * state.wageIndexFactor;

const legalFloor = (state: GameState, category: WageCategory): Cents => Math.ceil(toCents(category.minimumGross) * state.wageIndexFactor);

const fairRate = (state: GameState, category: WageCategory, skill: number, config: EngineConfig): Cents =>
  Math.max(legalFloor(state, category), Math.round(usualRate(state, category, config) * (1 + (skill - STANDARD_SKILL) / SKILL_PER_WAGE)));

function drawCandidate(state: GameState, search: JobSearch, category: WageCategory, name: string, index: number, dice: Dice, config: EngineConfig): Candidate {
  const { skill: range } = channelOf(search.channel);
  const skill = clampSkill(dice.integer(range) + (state.company.reputation - 50) / REPUTATION_PER_SKILL);
  const experienceYears = Math.max(0, Math.round((skill - 32) / 4 + dice.between({ min: -3, max: 3 })));
  const pitch = dice.pick(skill < 42 ? pitches.junior : skill < 65 ? pitches.regular : pitches.senior) ?? "";
  const asked = fairRate(state, category, skill, config) * (1 + dice.between(ASK_NOISE));
  return {
    id: `candidate-${state.dayNumber}-${index}`,
    name,
    wageCategoryCode: search.wageCategoryCode,
    workShare: search.workShare,
    experienceYears,
    pitch,
    skill,
    traits: drawTraits(dice),
    eagerness: dice.pick(EAGERNESS) ?? "medium",
    askedRate: Math.max(legalFloor(state, category), Math.round(asked)),
    isInterviewed: false,
    isNegotiated: false,
    availableUntil: addDays(state.currentDate, CANDIDATE_VALIDITY_DAYS),
  };
}

function receiveCandidates(state: GameState, config: EngineConfig): GameState {
  const { search, rngState } = state.people;
  if (search === null || search.answersOn > state.currentDate) return state;
  const category = config.sector.jointCommittee.wageCategories.find(({ code }) => code === search.wageCategoryCode);
  if (category === undefined) return updatePeople(state, { search: null });
  const dice = createDice(rngState);
  const used = new Set(state.employees.map(({ name }) => name));
  const free = names.filter((name) => !used.has(name));
  const pool = [...(free.length >= 4 ? free : names)];
  const candidates: Candidate[] = [];
  for (let index = 0; index < channelOf(search.channel).candidates; index += 1) {
    const [name = category.label] = pool.splice(dice.integer({ min: 0, max: pool.length - 1 }), 1);
    candidates.push(drawCandidate(state, search, category, name, index, dice, config));
  }
  return updatePeople(state, { search: null, candidates, rngState: dice.state() });
}

const updateCandidate = (state: GameState, id: string, changes: Partial<Candidate>): GameState =>
  updatePeople(state, { candidates: state.people.candidates.map((candidate) => (candidate.id === id ? { ...candidate, ...changes } : candidate)) });

const candidateOf = (state: GameState, id: string): Candidate | undefined => state.people.candidates.find((candidate) => candidate.id === id);

export const interviewEnergy = INTERVIEW_ENERGY;
export const canInterview = (state: GameState): boolean => state.life.energy >= INTERVIEW_ENERGY;

/** Action du joueur : un entretien révèle le métier, le caractère et la motivation. */
export function interviewCandidate(state: GameState, id: string): GameState {
  const candidate = candidateOf(state, id);
  if (candidate === undefined || candidate.isInterviewed || !canInterview(state)) return state;
  return updateCandidate(changeEnergy(state, -INTERVIEW_ENERGY), id, { isInterviewed: true });
}

/** Salaire proposé en négociant ; null si le barème l'interdit ou si c'est déjà discuté. */
export function lowerOffer(state: GameState, { wageCategoryCode, askedRate, isNegotiated }: Candidate, config: EngineConfig): Cents | null {
  const category = config.sector.jointCommittee.wageCategories.find(({ code }) => code === wageCategoryCode);
  if (category === undefined || isNegotiated) return null;
  const offer = Math.max(legalFloor(state, category), Math.round(askedRate * (1 - NEGOTIATED_CUT)));
  return offer < askedRate ? offer : null;
}

/** Action du joueur : propose moins. Accepté, refusé, ou le candidat s'en va. */
export function negotiateWage(state: GameState, id: string, config: EngineConfig): GameState {
  const candidate = candidateOf(state, id);
  const offer = candidate === undefined ? null : lowerOffer(state, candidate, config);
  if (candidate === undefined || offer === null) return state;
  const dice = createDice(state.people.rngState);
  const isAccepted = dice.roll() < ACCEPTANCE[candidate.eagerness];
  const isGone = !isAccepted && candidate.eagerness !== "high" && dice.roll() < WALK_AWAY;
  const rolled = updatePeople(state, { rngState: dice.state() });
  if (isGone) return updatePeople(rolled, { candidates: rolled.people.candidates.filter((other) => other.id !== id) });
  return updateCandidate(rolled, id, { isNegotiated: true, ...(isAccepted && { askedRate: offer }) });
}

/** Le futur travailleur, tel que l'embauche le créerait. */
export function candidateAsEmployee(state: GameState, id: string, fileDimona: boolean, config: EngineConfig): Employee | null {
  const candidate = candidateOf(state, id);
  if (candidate === undefined) return null;
  const { wageCategoryCode, workShare, name, skill, traits, askedRate } = candidate;
  return buildEmployee(state, { wageCategoryCode, workShare, fileDimona }, config, { name, skill, traits, grossRate: askedRate });
}

/** Action du joueur : engage. Les autres candidats restent disponibles, au cas où il en faudrait deux. */
export function hireCandidate(state: GameState, id: string, fileDimona: boolean, config: EngineConfig): GameState {
  const employee = candidateAsEmployee(state, id, fileDimona, config);
  if (employee === null) return state;
  const hired: GameState = { ...state, nextId: state.nextId + 1, employees: [...state.employees, employee] };
  return updatePeople(hired, { candidates: state.people.candidates.filter((candidate) => candidate.id !== id) });
}

export const dismissCandidates = (state: GameState): GameState => (state.people.candidates.length === 0 ? state : updatePeople(state, { candidates: [] }));

/** Transport : véhicules et chauffeurs si l'on engage une personne de plus ; null quand chacun aurait le sien. */
export function vehicleShortage(state: GameState, { sector }: EngineConfig): { readonly vehicles: number; readonly drivers: number } | null {
  if (mechanicOf(sector, "driving_time") === undefined) return null;
  const vehicles = state.assets.filter(({ kind }) => kind === "vehicle").length;
  const drivers = currentStaff(state).length + 2;
  return vehicles < drivers ? { vehicles, drivers } : null;
}

// ---------------------------------------------------------------------------
// Attentions
// ---------------------------------------------------------------------------

const careKey = (id: CareId, employeeId: string | null): string => (employeeId === null ? id : `${id}:${employeeId}`);

export const coursePoints = (skill: number): number => Math.min(MAXIMUM_SKILL - skill, skill < 60 ? 8 : skill < 75 ? 5 : 3);
export const outingCost = (state: GameState): Cents => toCents(care.outing.costPerPerson) * (currentStaff(state).length + 1);

export type CareObstacle = { readonly kind: "wait"; readonly until: IsoDate } | { readonly kind: "cash" | "energy" | "absent" | "mastered" };

/** Ce qui empêche une attention aujourd'hui ; null si elle est possible. `employeeId` null = toute l'équipe. */
export function careObstacle(state: GameState, id: CareId, employeeId: string | null, config: EngineConfig): CareObstacle | null {
  const { currentDate, people, life } = state;
  const employee = state.employees.find((item) => item.id === employeeId);
  const last = people.caredOn[careKey(id, employeeId)];
  const until = last === undefined ? null : addDays(last, care[id].everyDays);
  if (until !== null && until > currentDate) return { kind: "wait", until };
  if (id === "outing") return currentStaff(state).length > 0 && canAfford(state, outingCost(state)) ? null : { kind: "cash" };
  if (employee === undefined || !isEmployedOn(employee, currentDate) || employee.endsOn !== null) return { kind: "absent" };
  if (id === "raise") return null;
  if (!isAtWork(employee, currentDate)) return { kind: "absent" };
  if (id === "coffee") return life.energy >= care.coffee.energy ? null : { kind: "energy" };
  if (coursePoints(employee.skill) <= 0) return { kind: "mastered" };
  // La fiche de paie ne retient qu'une absence par mois : une formation n'efface pas une maladie.
  if (employee.absence !== null && employee.absence.until >= `${yearMonthOf(currentDate)}-01`) return { kind: "absent" };
  const net = toCents(care.course.cost);
  return canAfford(state, net + vatOn(net, "standard_21", config.law)) ? null : { kind: "cash" };
}

/** Action du joueur : un café, un repas d'équipe, une augmentation ou une formation. */
export function careFor(state: GameState, id: CareId, employeeId: string | null, config: EngineConfig): GameState {
  if (careObstacle(state, id, employeeId, config) !== null) return state;
  const { currentDate } = state;
  const noted = updatePeople(changeMorale(state, care[id].morale, employeeId), {
    caredOn: { ...state.people.caredOn, [careKey(id, employeeId)]: currentDate },
  });
  switch (id) {
    case "coffee":
      return changeEnergy(noted, -care.coffee.energy);
    case "outing":
      return refreshCashPosition(
        buyOnCredit(noted, { label: "Repas d'équipe", net: outingCost(state), hasVat: false, dueOn: currentDate }, config.law),
      );
    case "raise":
      return updateEmployee(noted, employeeId, (employee) => ({ ...employee, grossRate: Math.round(employee.grossRate * (1 + care.raise.rate)) }));
    case "course": {
      const from = nextBusinessDay(addDays(currentDate, 1), config.law);
      let until = from;
      for (let day = 1; day < care.course.days; day += 1) until = nextBusinessDay(addDays(until, 1), config.law);
      const paid = buyOnCredit(noted, { label: "Formation métier", net: toCents(care.course.cost), hasVat: true, dueOn: currentDate }, config.law);
      const sent = updateEmployee(paid, employeeId, (employee) => ({ ...employee, absence: { kind: "training", from, until } }));
      return refreshCashPosition(updatePeople(sent, { courses: [...sent.people.courses, { employeeId: employeeId ?? "", endsOn: until }] }));
    }
  }
}

const updateEmployee = (state: GameState, id: string | null, change: (employee: Employee) => Employee): GameState => ({
  ...state,
  employees: state.employees.map((employee) => (employee.id === id ? change(employee) : employee)),
});

function completeCourses(state: GameState): GameState {
  const done = state.people.courses.filter(({ endsOn }) => endsOn < state.currentDate);
  if (done.length === 0) return state;
  const trained = done.reduce(
    (current, { employeeId }) => updateEmployee(current, employeeId, (employee) => ({ ...employee, skill: employee.skill + coursePoints(employee.skill) })),
    state,
  );
  return updatePeople(trained, { courses: state.people.courses.filter((course) => !done.includes(course)) });
}

// ---------------------------------------------------------------------------
// Salaire et demandes d'augmentation
// ---------------------------------------------------------------------------

/** Ce qui manque au salaire pour suivre le métier acquis ; 0 si la personne est payée à son niveau. */
export function wageGap(state: GameState, employee: Employee, config: EngineConfig): Rate {
  const category = wageCategoryOf(employee, config);
  // Au niveau ordinaire, le barème suffit.
  if (category === undefined || employee.skill <= STANDARD_SKILL) return 0;
  return Math.max(0, fairRate(state, category, employee.skill, config) / employee.grossRate - 1);
}

/** En fin de mois, une personne qui a progressé peut demander à être payée comme telle. */
function askForRaise(state: GameState, config: EngineConfig): GameState {
  const { currentDate, people } = state;
  if (!isMonthEnd(currentDate)) return state;
  const isDue = (employee: Employee): boolean => {
    const last = people.caredOn[`asked:${employee.id}`];
    return (
      isEmployedOn(employee, currentDate) &&
      employee.endsOn === null &&
      daysBetween(employee.startsOn, currentDate) >= RAISE_REQUEST.minimumServiceDays &&
      (last === undefined || daysBetween(last, currentDate) >= RAISE_REQUEST.everyDays) &&
      wageGap(state, employee, config) >= RAISE_REQUEST.minimumGap
    );
  };
  const waiting = state.employees.filter(isDue);
  if (waiting.length === 0) return state;
  const dice = createDice(people.rngState);
  const asking = waiting.find(() => dice.roll() < RAISE_REQUEST.probability);
  const rolled = updatePeople(state, { rngState: dice.state() });
  if (asking === undefined) return rolled;
  const rate = Math.min(RAISE_REQUEST.maximum, Math.round(wageGap(state, asking, config) * 1000) / 1000);
  const noted = updatePeople(rolled, { caredOn: { ...people.caredOn, [`asked:${asking.id}`]: currentDate } });
  return raiseEvent(noted, {
    kind: "team_drama",
    severity: "critical",
    title: "Vous avez cinq minutes ?",
    body: `${asking.name} ferme la porte et pose une fiche de paie sur la table. Le métier a progressé, le salaire non. L'argument se tient.`,
    relatedEntityId: asking.id,
    choices: [
      { id: "pay", label: "Payer au niveau du métier", effects: [{ kind: "raise_wage", rate }, { kind: "morale", delta: 12, scope: "target" }] },
      { id: "later", label: "Promettre d'en reparler", effects: [{ kind: "energy", delta: -3 }, { kind: "morale", delta: -6, scope: "target" }] },
      { id: "refuse", label: "Refuser net", effects: [{ kind: "morale", delta: -18, scope: "target" }] },
    ],
  });
}

/** Chaque jour : réponses à l'annonce, candidats partis ailleurs, formations terminées. */
export function runPeople(state: GameState, config: EngineConfig): GameState {
  const { candidates } = state.people;
  const still = candidates.filter(({ availableUntil }) => availableUntil >= state.currentDate);
  const current = still.length === candidates.length ? state : updatePeople(state, { candidates: still });
  return askForRaise(completeCourses(receiveCandidates(current, config)), config);
}
