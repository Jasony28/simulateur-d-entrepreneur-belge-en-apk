/** Équipe du nettoyage : formations, renforts, fatigue physique, accidents et avantages. */
import type { BenefitId, CertificationId, CleaningConfig, CleaningStudent, MobilityMode, OwnerRole } from "../../types/cleaning";
import type { Cents, ClientContract, Employee, GameState, IsoDate } from "../../types/game";
import { isEmployedOn, monthlyGross, socialContributions } from "../belgianPayroll";
import { addDays, daysBetween, isBusinessDay, isMonthEnd, monthOf, monthsBetween, nextBusinessDay } from "../calendar";
import { raiseTemplateEvent } from "../eventTemplates";
import { changeEnergy, isOwnerOff } from "../life";
import { applyRate, sumCents, toCents } from "../money";
import { isAtWork } from "../staffing";
import { addAccruals, addLiability, buyOnCredit, canPay, raiseEvent, recordExpense, refreshCashPosition, type EngineConfig } from "../state";
import { vatOn } from "../belgianTax";
import { averageHourlyGross, HOURS_PER_DAY, payAllowance, payExtraWages, premiumPerHour, workdaysPaid } from "./costs";
import {
  BUSINESS_DAYS_PER_MONTH,
  contextOf,
  nextCleaningId,
  OWNER_ID,
  presentStaff,
  profileOf,
  rollCleaning,
  runningSites,
  updateCleaning,
  updateWorker,
  WEEKS_PER_MONTH,
  type CleaningContext,
  type RunningSite,
} from "./core";
import { assignedStaff, idleDailyHours, travelPlan } from "./planning";
import { hasLaundry, rangeOf } from "./supplies";
import { usefulGear } from "./quote";

const YEAR_IN_DAYS = 365;
/** Fatigue physique d'une équipe ordinaire : elle ne change pas les absences. */
export const NEUTRAL_STRAIN = 40;
const IN_HOUSE_WORKWEAR_FACTOR = 0.35;

// ---------------------------------------------------------------------------
// Formations
// ---------------------------------------------------------------------------

const holds = (state: GameState, workerId: string, id: CertificationId): boolean =>
  profileOf(state, workerId).certificationIds.includes(id);

const isOwnerInField = (state: GameState): boolean => state.cleaning !== null && state.cleaning.ownerRole !== "office";

/** Formations détenues dans l'entreprise. Celles du dirigeant comptent même s'il reste au bureau : l'écran les dit acquises. */
export const heldCertifications = (state: GameState): ReadonlySet<CertificationId> =>
  new Set([
    ...presentStaff(state).flatMap(({ id }) => profileOf(state, id).certificationIds),
    ...profileOf(state, OWNER_ID).certificationIds,
  ]);

/** Formations qui manquent sur un chantier : dans l'équipe affectée, ou dans toute l'entreprise sans affectation. */
export function missingCertifications(
  state: GameState,
  { contract, service }: Pick<RunningSite, "contract" | "service">,
): readonly CertificationId[] {
  const team = assignedStaff(state, contract);
  if (team.length === 0) {
    const held = heldCertifications(state);
    return service.certificationIds.filter((id) => !held.has(id));
  }
  return service.certificationIds.filter((id) => !team.some((employee) => holds(state, employee.id, id)));
}

type TrainingObstacle = "held" | "booked" | "cash";

export function trainingObstacle(state: GameState, workerId: string, id: CertificationId, config: EngineConfig): TrainingObstacle | null {
  const context = contextOf(state, config);
  const template = context?.deep.certifications.find((item) => item.id === id);
  const profile = profileOf(state, workerId);
  if (template === undefined || profile.certificationIds.includes(id)) return "held";
  if (profile.training !== null) return "booked";
  const net = toCents(template.cost);
  return canPay(state, net + vatOn(net, "standard_21", config.law)) ? null : "cash";
}

/** Action du joueur : un jour de formation, le prochain jour ouvrable. "owner" désigne le dirigeant. */
export function trainWorker(state: GameState, workerId: string, id: CertificationId, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const template = context?.deep.certifications.find((item) => item.id === id);
  if (template === undefined || trainingObstacle(state, workerId, id, config) !== null) return state;
  const on = nextBusinessDay(addDays(state.currentDate, 1), config.law);
  const paid = buyOnCredit(
    state,
    { label: `Formation ${template.label}`, net: toCents(template.cost), hasVat: true, dueOn: state.currentDate },
    config.law,
  );
  return refreshCashPosition(updateWorker(paid, workerId, { training: { certificationId: id, on } }));
}

const isInTraining = (state: GameState, workerId: string, date: IsoDate): boolean => profileOf(state, workerId).training?.on === date;

function completeTraining(state: GameState): GameState {
  if (state.cleaning === null) return state;
  return Object.entries(state.cleaning.workers).reduce((current, [workerId, { training, certificationIds }]) => {
    if (training === null || training.on >= state.currentDate) return current;
    return updateWorker(current, workerId, { training: null, certificationIds: [...certificationIds, training.certificationId] });
  }, state);
}

// ---------------------------------------------------------------------------
// Renforts
// ---------------------------------------------------------------------------

/** Action du joueur : le dirigeant reste au bureau, partage son temps ou va sur le terrain. */
export const setOwnerRole = (state: GameState, ownerRole: OwnerRole): GameState => updateCleaning(state, { ownerRole });

/** Action du joueur : voiture indemnisée ou vélo pour les trajets courts. */
export const setMobility = (state: GameState, mobility: MobilityMode): GameState => updateCleaning(state, { mobility });

/** Heures que le dirigeant preste ; `usual` hors du nettoyage. */
export const ownerFieldHours = (state: GameState, usual: number, config: EngineConfig): number => {
  const context = contextOf(state, config);
  return context === null ? usual : context.deep.settings.owner[context.cleaning.ownerRole].dailyHours;
};

export const ownerRoleEnergy = (state: GameState, config: EngineConfig): number => {
  const context = contextOf(state, config);
  return context === null ? 0 : context.deep.settings.owner[context.cleaning.ownerRole].dailyEnergy;
};

/** Action du joueur : équipe volante, polyvalente et un peu mieux payée. */
export const setFlying = (state: GameState, employeeId: string, isFlying: boolean): GameState =>
  updateWorker(state, employeeId, { role: isFlying ? "flying" : "regular" });

/** Heures par mois encore possibles avant le temps plein. */
export const extraHoursRoom = ({ workShare }: Employee, { sector }: EngineConfig): number =>
  Math.floor((1 - workShare) * sector.jointCommittee.weeklyHours * WEEKS_PER_MONTH);

/** Action du joueur : heures complémentaires demandées à un temps partiel, sans dépasser un temps plein. */
export function setExtraHours(state: GameState, employeeId: string, hours: number, config: EngineConfig): GameState {
  const employee = state.employees.find(({ id }) => id === employeeId);
  if (employee === undefined) return state;
  return updateWorker(state, employeeId, { extraMonthlyHours: Math.max(0, Math.min(hours, extraHoursRoom(employee, config))) });
}

const QUOTA_WARNING_SHARE = 0.9;

export function hireStudent(state: GameState, weeklyHours: number, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const { pool } = context.deep.settings;
  const { students } = context.cleaning;
  if (students.length >= pool.maximumStudents || !pool.studentWeeklyHours.includes(weeklyHours)) return state;
  const [name, rolled] = rollCleaning(state, (dice) =>
    dice.pick(pool.studentNames.filter((item) => !students.some((student) => student.name === item))),
  );
  const [id, numbered] = nextCleaningId(rolled, "student");
  const student: CleaningStudent = {
    id,
    name: name ?? "Étudiant",
    weeklyHours,
    startsOn: addDays(state.currentDate, 1),
    yearHours: 0,
    unpaidHours: 0,
    unpaidOverQuotaHours: 0,
    isWarned: false,
  };
  return updateCleaning(numbered, { students: [...students, student] });
}

const updateStudent = (state: GameState, studentId: string, change: (student: CleaningStudent) => CleaningStudent): GameState =>
  updateCleaning(state, { students: (state.cleaning?.students ?? []).map((item) => (item.id === studentId ? change(item) : item)) });

/** Action du joueur : fin du contrat étudiant ; ses heures prestées sont payées aujourd'hui. */
export function endStudent(state: GameState, studentId: string, config: EngineConfig): GameState {
  const paid = payStudents(state, [studentId], config);
  return refreshCashPosition(
    updateCleaning(paid, { students: (paid.cleaning?.students ?? []).filter(({ id }) => id !== studentId) }),
  );
}

/** Coût total d'une heure d'étudiant, dans le contingent ou au-delà. */
export function studentHourlyCost(state: GameState, isOverQuota: boolean, config: EngineConfig): Cents {
  const context = contextOf(state, config);
  if (context === null) return 0;
  const gross = Math.round(toCents(context.deep.settings.pool.studentHourlyGross) * state.wageIndexFactor);
  return gross + studentContributions(gross, isOverQuota, config).employer;
}

function studentContributions(gross: Cents, isOverQuota: boolean, { law, sector }: EngineConfig) {
  if (!isOverQuota) {
    return { employee: applyRate(gross, law.students.studentRate.value), employer: applyRate(gross, law.students.employerRate.value) };
  }
  const { workerStatus, extraEmployerContributionRate } = sector.jointCommittee;
  const ordinary = socialContributions(gross, workerStatus, extraEmployerContributionRate, 0, law);
  return { employee: ordinary.employee, employer: ordinary.employer + ordinary.annualHolidayContribution };
}

function payStudents(state: GameState, studentIds: readonly string[], config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const hourly = toCents(context.deep.settings.pool.studentHourlyGross) * state.wageIndexFactor;
  return context.cleaning.students
    .filter(({ id }) => studentIds.includes(id))
    .reduce((current, student) => {
      const reduced = Math.round(student.unpaidHours * hourly);
      const ordinary = Math.round(student.unpaidOverQuotaHours * hourly);
      const gross = reduced + ordinary;
      if (gross === 0) return current;
      const parts = [studentContributions(reduced, false, config), studentContributions(ordinary, true, config)];
      const employee = sumCents(parts.map((part) => part.employee));
      const employer = sumCents(parts.map((part) => part.employer));
      const owed = addLiability(current, "wages", `Étudiant ${student.name}`, gross - employee, state.currentDate);
      const accrued = recordExpense(addAccruals(owed, { socialSecurity: employee + employer }), gross + employer);
      return updateStudent(accrued, student.id, (item) => ({ ...item, unpaidHours: 0, unpaidOverQuotaHours: 0 }));
    }, state);
}

/** Heures d'étudiants du jour : le contingent annuel se vide, puis les cotisations ordinaires s'appliquent. */
function workStudents(state: GameState, config: EngineConfig): GameState {
  const quota = config.law.students.yearlyHours.value;
  return (state.cleaning?.students ?? []).reduce((current, student) => {
    const isNewYear = state.currentDate.endsWith("-01-01");
    const before = isNewYear ? 0 : student.yearHours;
    const hours = isBusinessDay(state.currentDate, config.law) && student.startsOn <= state.currentDate ? student.weeklyHours / 5 : 0;
    const over = Math.max(0, before + hours - quota) - Math.max(0, before - quota);
    const yearHours = before + hours;
    const isWarned = isNewYear ? false : student.isWarned;
    const mustWarn = !isWarned && yearHours >= quota * QUOTA_WARNING_SHARE;
    const worked = updateStudent(current, student.id, (item) => ({
      ...item,
      yearHours,
      unpaidHours: item.unpaidHours + hours - over,
      unpaidOverQuotaHours: item.unpaidOverQuotaHours + over,
      isWarned: isWarned || mustWarn,
    }));
    if (!mustWarn) return worked;
    return raiseTemplateEvent(worked, "student_quota", student.id, student.name, config);
  }, state);
}

interface AgencyQuote {
  readonly hours: number;
  readonly net: Cents;
}

export function agencyQuote(state: GameState, people: number, days: number, config: EngineConfig): AgencyQuote {
  const context = contextOf(state, config);
  if (context === null) return { hours: 0, net: 0 };
  const { agencyDailyHours, agencyHourlyCost } = context.deep.settings.pool;
  const hours = people * days * agencyDailyHours;
  return { hours, net: Math.round(hours * toCents(agencyHourlyCost) * state.wageIndexFactor) };
}

export const isAgencyBooked = ({ cleaning, currentDate }: GameState): boolean =>
  cleaning?.agency != null && cleaning.agency.until >= currentDate;

/** Action du joueur : intérimaires dès le prochain jour ouvrable. L'agence s'occupe de la Dimona. */
export function bookAgency(state: GameState, people: number, days: number, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || isAgencyBooked(state) || people < 1 || days < 1) return state;
  const [productivity, rolled] = rollCleaning(state, (dice) => dice.between(context.deep.settings.pool.agencyProductivity));
  const from = nextBusinessDay(addDays(state.currentDate, 1), config.law);
  let until = from;
  for (let day = 1; day < days; day += 1) until = nextBusinessDay(addDays(until, 1), config.law);
  const { net } = agencyQuote(state, people, days, config);
  const dueOn = addDays(state.currentDate, config.law.invoicing.defaultPaymentTermDays.value);
  const booked = buyOnCredit(rolled, { label: `Intérim, ${people} × ${days} j`, net, hasVat: true, dueOn }, config.law);
  return refreshCashPosition(updateCleaning(booked, { agency: { people, from, until, productivity } }));
}

/** Heures des renforts pour une date, rendement compris. */
function poolHours(state: GameState, date: IsoDate, { cleaning, deep }: CleaningContext): number {
  const { pool } = deep.settings;
  const students = cleaning.students
    .filter(({ startsOn }) => startsOn <= date)
    .reduce((total, { weeklyHours }) => total + weeklyHours / 5, 0) * pool.studentProductivity;
  const { agency } = cleaning;
  const agencyHours = agency !== null && agency.from <= date && agency.until >= date
    ? agency.people * pool.agencyDailyHours * agency.productivity
    : 0;
  const extra = presentStaff(state)
    .filter((employee) => isAtWork(employee, date))
    .reduce((total, { id }) => total + profileOf(state, id).extraMonthlyHours / BUSINESS_DAYS_PER_MONTH, 0);
  return students + agencyHours + extra;
}

/** Heures réellement disponibles sur place : renforts en plus ; trajets, temps perdu et formations en moins. */
export function fieldCapacity(state: GameState, date: IsoDate, hours: number, config: EngineConfig): number {
  const context = contextOf(state, config);
  if (context === null) return hours;
  const { cleaning, deep } = context;
  const atWork = state.employees.filter((employee) => isAtWork(employee, date));
  const leaks = (atWork.length * cleaning.leakMinutes) / 60;
  const trained = atWork.filter(({ id }) => isInTraining(state, id, date)).reduce((total, { workShare }) => total + workShare * HOURS_PER_DAY, 0);
  const ownerTrained = isInTraining(state, OWNER_ID, date) && !isOwnerOff(state, date)
    ? deep.settings.owner[cleaning.ownerRole].dailyHours
    : 0;
  const plan = travelPlan(state, deep);
  const travel = state.contracts
    .filter(({ startsOn }) => startsOn <= date)
    .reduce((total, { id }) => total + (plan.get(id)?.dailyHours ?? 0), 0);
  const lost = leaks + trained + ownerTrained + travel + idleDailyHours(state, config);
  const familiarity = 1 + deep.settings.planning.familiarityGain * plannedShare(state, deep);
  return Math.max(0, hours * familiarity + poolHours(state, date, context) - lost);
}

/** Part des heures récurrentes confiée à une équipe fixe. */
function plannedShare(state: GameState, deep: CleaningConfig): number {
  const recurring = runningSites(state, deep).filter(({ site }) => site.visitsPerWeek > 0);
  const hoursOf = (sites: readonly RunningSite[]): number => sites.reduce((total, { contract }) => total + contract.requiredHours, 0);
  const total = hoursOf(recurring);
  return total === 0 ? 0 : hoursOf(recurring.filter(({ contract }) => assignedStaff(state, contract).length > 0)) / total;
}

// ---------------------------------------------------------------------------
// Pénibilité et accidents
// ---------------------------------------------------------------------------

export const averageStrain = (state: GameState): number => {
  const team = presentStaff(state);
  return team.length === 0 ? NEUTRAL_STRAIN : team.reduce((total, { id }) => total + profileOf(state, id).strain, 0) / team.length;
};

/** Multiplie le risque de maladie ; 1 hors du nettoyage ou pour une équipe ordinaire. */
export function strainSickness(state: GameState, config: EngineConfig): number {
  const context = contextOf(state, config);
  if (context === null) return 1;
  return Math.max(0.6, 1 + ((averageStrain(state) - NEUTRAL_STRAIN) / 100) * context.deep.settings.strain.sicknessWeight);
}

/** Dureté du travail d'une personne : ses chantiers, ou la moyenne de l'entreprise si elle n'en a pas. */
function workHardness(state: GameState, employee: Employee, context: CleaningContext): number {
  const { cleaning, deep } = context;
  const all = runningSites(state, deep);
  const own = all.filter(({ contract }) => contract.assignedEmployeeIds.includes(employee.id));
  const sites = own.length > 0 ? own : all;
  const hours = sites.reduce((total, { contract }) => total + contract.requiredHours, 0);
  if (hours === 0) return 0.6;
  const load = sites.reduce((total, { contract, site, service }) => {
    const saved = usefulGear(state, site, deep).reduce((sum, { strainSaved }) => sum + strainSaved, 0);
    const pace = site.pace === "fast" ? 1.15 : 1;
    return total + contract.requiredHours * service.hardness * pace * (1 - Math.min(0.5, saved));
  }, 0);
  return (load / hours) * rangeOf(deep, cleaning.range).strain;
}

const startLeave = (state: GameState, employeeId: string, days: number): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employee.id === employeeId
      ? { ...employee, absence: { kind: "sickness", from: state.currentDate, until: addDays(state.currentDate, days - 1) } }
      : employee,
  ),
});

/** Arrêt lié au travail : absence, et une prime d'assurance qui s'en souvient un an. */
export function recordIncident(state: GameState, employeeId: string | null, days: number): GameState {
  const employee = state.employees.find(({ id }) => id === employeeId);
  const counted = updateCleaning(state, { incidents: [...(state.cleaning?.incidents ?? []), state.currentDate] });
  return employee === undefined || !isAtWork(employee, state.currentDate) ? counted : startLeave(counted, employee.id, days);
}

/** Une seule absence par mois : la fiche de paie n'en retient qu'une par travailleur. */
const canBeAbsent = (employee: Employee, date: IsoDate): boolean =>
  isAtWork(employee, date) && employee.endsOn === null &&
  (employee.absence === null || employee.absence.until.slice(0, 7) < date.slice(0, 7));

function rollAccidents(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isBusinessDay(state.currentDate, config.law)) return state;
  const { strain } = context.deep.settings;
  const team = presentStaff(state).filter((employee) => canBeAbsent(employee, state.currentDate));
  const [victim, rolled] = rollCleaning(state, (dice) =>
    team.find((employee) => {
      const profile = profileOf(state, employee.id);
      const untrained = profile.certificationIds.length === 0 ? 1.3 : 1;
      const risk = strain.accidentDailyProbability * workHardness(state, employee, context) * (0.6 + profile.strain / 100) * untrained;
      return dice.roll() < risk;
    }),
  );
  if (victim === undefined) return rolled;
  const [days, drawn] = rollCleaning(rolled, (dice) => dice.integer(strain.accidentDays));
  const shortened = heldCertifications(state).has("first_aid") ? Math.max(2, Math.round(days * 0.6)) : days;
  return raiseTemplateEvent(recordIncident(drawn, victim.id, shortened), "work_accident", victim.id, victim.name, config);
}

/** Fin de mois : le corps encaisse, puis récupère. Au-delà d'un seuil, le dos lâche parfois. */
function updateStrain(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const { strain } = context.deep.settings;
  return presentStaff(state).reduce((current, employee) => {
    const before = profileOf(current, employee.id).strain;
    const gain = strain.monthlyGain * workHardness(state, employee, context) * (0.5 + employee.workShare / 2);
    const after = Math.min(100, Math.max(0, Math.round((before + gain - before * strain.recoveryRate) * 10) / 10));
    const strained = updateWorker(current, employee.id, { strain: after });
    if (after < strain.injuryThreshold || !canBeAbsent(employee, state.currentDate)) return strained;
    const [isHurt, rolled] = rollCleaning(strained, (dice) => dice.roll() < strain.injuryProbability * (after / strain.injuryThreshold) ** 2);
    if (!isHurt) return rolled;
    return raiseEvent(recordIncident(rolled, employee.id, strain.injuryDays), {
      kind: "worker_sick",
      severity: "warning",
      title: "Le dos a lâché",
      body: `${employee.name} est en arrêt pour ${strain.injuryDays} jours : douleurs au dos et aux épaules. Du matériel plus léger et des produits doux réduisent ce risque.`,
      relatedEntityId: employee.id,
    });
  }, state);
}

export const recentIncidents = ({ cleaning, currentDate }: GameState): number =>
  (cleaning?.incidents ?? []).filter((date) => daysBetween(date, currentDate) < YEAR_IN_DAYS).length;

/** Surprime mensuelle de l'assurance loi après des sinistres. */
export const insuranceSurcharge = (state: GameState, deep: CleaningConfig): Cents =>
  Math.min(deep.settings.strain.maximumInsuredIncidents, recentIncidents(state)) * toCents(deep.settings.strain.insurancePerIncident);

// ---------------------------------------------------------------------------
// Avantages
// ---------------------------------------------------------------------------

export const toggleBenefit = (state: GameState, id: BenefitId): GameState => {
  const current = state.cleaning?.benefitIds ?? [];
  return updateCleaning(state, { benefitIds: current.includes(id) ? current.filter((item) => item !== id) : [...current, id] });
};

const activeBenefits = (state: GameState, config: EngineConfig) =>
  contextOf(state, config)?.deep.benefits.filter(({ id }) => state.cleaning?.benefitIds.includes(id)) ?? [];

export const benefitMorale = (state: GameState, config: EngineConfig): number =>
  activeBenefits(state, config).reduce((total, { morale }) => total + morale, 0);

/** Multiplie le risque qu'une offre extérieure soit acceptée. */
export const benefitRetention = (state: GameState, config: EngineConfig): number =>
  activeBenefits(state, config).reduce((total, { departure }) => total * departure, 1);

/** Ancienneté qui compte pour le préavis et la fidélité, reprise comprise. */
export const seniorityStart = (state: GameState, { id, startsOn }: Employee): IsoDate => profileOf(state, id).seniorityFrom ?? startsOn;

const fullTimeEquivalents = (state: GameState): number => presentStaff(state).reduce((total, { workShare }) => total + workShare, 0);

/** Prime de fidélité de l'année, brute, pour toute l'équipe. */
export function loyaltyBonus(state: GameState, config: EngineConfig): Cents {
  const context = contextOf(state, config);
  if (context === null) return 0;
  const rate = context.deep.settings.benefitCosts.loyaltyRatePerYear;
  return sumCents(
    presentStaff(state).map((employee) => {
      const years = Math.floor(monthsBetween(seniorityStart(state, employee), state.currentDate) / 12);
      return applyRate(monthlyGross(employee, config.sector.jointCommittee), Math.min(1, years * rate));
    }),
  );
}

export const ecoVouchers = (state: GameState, { law }: EngineConfig): Cents =>
  Math.round(fullTimeEquivalents(state) * toCents(law.cleaning.ecoVoucherYearlyMaximum.value));

/** Coût patronal mensuel moyen d'un avantage, net de ce qu'il remplace. */
export function benefitMonthlyCost(state: GameState, id: BenefitId, config: EngineConfig): Cents {
  const context = contextOf(state, config);
  if (context === null) return 0;
  const { law } = config;
  const { benefitCosts } = context.deep.settings;
  const people = presentStaff(state).length;
  switch (id) {
    case "eco_vouchers":
      return Math.round(ecoVouchers(state, config) / 12);
    case "meal_vouchers": {
      const maximum = law.cleaning.mealVoucherEmployerMaximum.value - law.cleaning.mealVoucherEmployerShare.value;
      return Math.round(workdaysPaid(state) * toCents(Math.min(benefitCosts.mealVoucherEmployerShare, maximum)));
    }
    case "loyalty_bonus":
      return Math.round(loyaltyBonus(state, config) / 12);
    case "work_phone":
      return people * toCents(benefitCosts.phoneMonthly);
    case "workwear": {
      const washing = toCents(benefitCosts.workwearMonthly) * (hasLaundry(state, context) ? IN_HOUSE_WORKWEAR_FACTOR : 1);
      return Math.round(people * washing) - workwearAllowance(state, law.cleaning.workwearWeeklyAllowance.value);
    }
  }
}

const workwearAllowance = (state: GameState, weekly: number): Cents =>
  Math.round(fullTimeEquivalents(state) * toCents(weekly * WEEKS_PER_MONTH) * state.wageIndexFactor);

// ---------------------------------------------------------------------------
// Paie complémentaire du mois
// ---------------------------------------------------------------------------

interface ExtraPay {
  readonly premiums: Cents;
  readonly extraHours: Cents;
  readonly flying: Cents;
}

/** Bruts à payer en plus des salaires de base. `premiums` vient des heures réellement prestées. */
function extraPay(state: GameState, premiums: Cents, { law, sector }: EngineConfig): ExtraPay {
  const { extraHoursMonthlyCredit, extraHoursPremiumRate } = law.partTime;
  const team = presentStaff(state);
  const extraHours = team.map(({ id, grossRate }) => {
    const hours = profileOf(state, id).extraMonthlyHours;
    const overCredit = Math.max(0, hours - extraHoursMonthlyCredit.value);
    return Math.round(grossRate * (hours + overCredit * extraHoursPremiumRate.value));
  });
  const premium = sector.cleaning?.settings.pool.flyingWagePremium ?? 0;
  const flying = team
    .filter(({ id }) => profileOf(state, id).role === "flying")
    .map((employee) => applyRate(monthlyGross(employee, sector.jointCommittee), premium));
  return { premiums, extraHours: sumCents(extraHours), flying: sumCents(flying) };
}

/** Le dernier jour du mois : primes, renforts, avantages et assurance. */
export function paySocialExtras(state: GameState, premiums: Cents, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isMonthEnd(state.currentDate)) return state;
  const { cleaning, deep } = context;
  const { law } = config;
  const { currentDate } = state;
  const { benefitCosts, travel, clocking } = deep.settings;
  const extra = extraPay(state, premiums, config);
  const days = workdaysPaid(state);
  const dueOn = currentDate;
  const team = presentStaff(state);
  const has = (id: BenefitId): boolean => cleaning.benefitIds.includes(id);

  let next = payStudents(state, cleaning.students.map(({ id }) => id), config);
  next = payExtraWages(next, extra.premiums, "Primes nuit, week-end et pénibilité", config);
  next = payExtraWages(next, extra.extraHours, "Heures complémentaires", config);
  next = payExtraWages(next, extra.flying, "Supplément équipe volante", config);

  const maximumShare = law.cleaning.mealVoucherEmployerMaximum.value;
  const usualShare = law.cleaning.mealVoucherEmployerShare.value;
  const voucher = has("meal_vouchers") ? Math.min(maximumShare, usualShare + benefitCosts.mealVoucherEmployerShare) : usualShare;
  next = payAllowance(next, Math.round(days * toCents(voucher)), "Chèques-repas");
  const { carAllowancePerKm, bicycleAllowancePerKm, workwearWeeklyAllowance } = law.cleaning;
  const perKm = cleaning.mobility === "bike" ? bicycleAllowancePerKm.value : carAllowancePerKm.value;
  next = payAllowance(next, Math.round(days * travel.commuteKilometres * perKm * 100), "Trajets domicile-chantier");
  const washing = toCents(benefitCosts.workwearMonthly) * (hasLaundry(state, context) ? IN_HOUSE_WORKWEAR_FACTOR : 1);
  next = has("workwear")
    ? buyOnCredit(next, { label: "Tenues lavées", net: Math.round(team.length * washing), hasVat: true, dueOn }, law)
    : payAllowance(next, workwearAllowance(state, workwearWeeklyAllowance.value), "Entretien des tenues");
  if (has("work_phone")) {
    next = buyOnCredit(next, { label: "Téléphones de l'équipe", net: team.length * toCents(benefitCosts.phoneMonthly), hasVat: true, dueOn }, law);
  }
  if (has("eco_vouchers") && monthOf(currentDate) === 6) next = payAllowance(next, ecoVouchers(state, config), "Éco-chèques");
  if (has("loyalty_bonus") && monthOf(currentDate) === law.cleaning.yearEndPaymentMonth.value) {
    next = payExtraWages(next, loyaltyBonus(state, config), "Prime de fidélité", config);
  }
  if (cleaning.clocking === "software") {
    const net = toCents(clocking.softwareMonthlyBase + clocking.softwareMonthlyPerUser * team.length);
    next = buyOnCredit(next, { label: "Pointage QR et GPS", net, hasVat: true, dueOn }, law);
  }
  next = buyOnCredit(next, { label: "Surprime assurance loi", net: insuranceSurcharge(state, deep), hasVat: false, dueOn }, law);
  return updateStrain(next, config);
}

/** Chaque jour : fin des formations, étudiants, présence et accidents. */
export function liveWorkforce(state: GameState, config: EngineConfig): GameState {
  if (contextOf(state, config) === null) return state;
  const worked = workStudents(completeTraining(state), config);
  return rollAccidents(countAttendance(worked, config), config);
}

function countAttendance(state: GameState, config: EngineConfig): GameState {
  const { cleaning, currentDate } = state;
  if (cleaning === null || !isBusinessDay(currentDate, config.law)) return state;
  const team = state.employees.filter((employee) => isEmployedOn(employee, currentDate));
  const missed = team.filter((employee) => !isAtWork(employee, currentDate)).length;
  const { attendance } = cleaning;
  return updateCleaning(state, { attendance: { expected: attendance.expected + team.length, missed: attendance.missed + missed } });
}

/** Vrai si quelqu'un peut venir un samedi : affecté, volant, étudiant, intérimaire ou dirigeant de terrain. */
export function saturdayCrew(state: GameState, contracts: readonly ClientContract[], { cleaning }: CleaningContext): number {
  const assigned = new Set(contracts.flatMap((contract) => assignedStaff(state, contract).map(({ id }) => id)));
  const onCall = presentStaff(state).filter((employee) => isAtWork(employee, state.currentDate));
  const staff = onCall.filter(({ id }) => assigned.has(id) || profileOf(state, id).role === "flying").length;
  // Parmi les autres, on trouve en général un volontaire sur trois.
  const volunteers = Math.ceil((onCall.length - staff) / 3);
  const owner = isOwnerInField(state) && !isOwnerOff(state, state.currentDate) ? 1 : 0;
  const agency = cleaning.agency !== null && cleaning.agency.from <= state.currentDate && cleaning.agency.until >= state.currentDate ? cleaning.agency.people : 0;
  return staff + volunteers + owner + cleaning.students.length + agency;
}

/** Prime horaire affichée au joueur. */
export const premiumPreview = (state: GameState, kind: Parameters<typeof premiumPerHour>[0], config: EngineConfig): Cents =>
  Math.round(premiumPerHour(kind, averageHourlyGross(state, config), config, state.wageIndexFactor));

/** L'énergie d'une vérification du pointage. */
export function checkClocking(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || context.cleaning.isClockingChecked) return state;
  const { checkedLeakFactor, checkEnergy } = context.deep.settings.clocking;
  return changeEnergy(
    updateCleaning(state, { isClockingChecked: true, leakMinutes: Math.round(context.cleaning.leakMinutes * checkedLeakFactor * 10) / 10 }),
    -checkEnergy,
  );
}

