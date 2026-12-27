/**
 * Paie belge : fonctions pures. Tous les taux viennent de `law`, les règles sectorielles de
 * `jointCommittee`. Les simplifications assumées sont listées dans belgium.json (meta).
 */
import type {
  Cents,
  Employee,
  EntityId,
  IsoDate,
  JointCommitteeConfig,
  LawConfig,
  Rate,
  WorkerStatus,
} from "../types/game";
import { addDays, daysBetween, isWeekday, monthOf, monthsBetween, quartersBetween, yearMonthOf, yearOf } from "./calendar";
import { applyRate, progressiveAmount, sumCents, toCents } from "./money";

const MONTHS_PER_YEAR = 12;
const WEEKS_PER_YEAR = 52;
const MONTHS_PER_QUARTER = 3;

// ---------------------------------------------------------------------------
// Salaire de base
// ---------------------------------------------------------------------------

/** Brut mensuel moyen à temps plein : un ouvrier est payé à l'heure, un employé au mois. */
export function fullTimeMonthlyGross(
  employee: Pick<Employee, "workerStatus" | "grossRate">,
  jointCommittee: JointCommitteeConfig,
): Cents {
  return employee.workerStatus === "blue_collar"
    ? Math.round((employee.grossRate * jointCommittee.weeklyHours * WEEKS_PER_YEAR) / MONTHS_PER_YEAR)
    : employee.grossRate;
}

export const monthlyGross = (employee: Employee, jointCommittee: JointCommitteeConfig): Cents =>
  applyRate(fullTimeMonthlyGross(employee, jointCommittee), employee.workShare);

export const isEmployedOn = (employee: Employee, date: IsoDate): boolean =>
  employee.startsOn <= date && (employee.endsOn === null || employee.endsOn >= date);

// ---------------------------------------------------------------------------
// Cotisations ONSS
// ---------------------------------------------------------------------------

export interface SocialContributions {
  /** Base ONSS : 108 % du brut pour un ouvrier. */
  readonly base: Cents;
  readonly employee: Cents;
  /** Part patronale trimestrielle, réduction déduite. */
  readonly employer: Cents;
  readonly reduction: Cents;
  /** Vacances ouvriers, payées par avis annuel l'année suivante. */
  readonly annualHolidayContribution: Cents;
}

export function socialContributions(
  gross: Cents,
  workerStatus: WorkerStatus,
  extraEmployerRate: Rate,
  availableReduction: Cents,
  law: LawConfig,
): SocialContributions {
  const rates = law.employerContributions;
  const isBlueCollar = workerStatus === "blue_collar";
  const base = isBlueCollar ? applyRate(gross, rates.blueCollarBaseMultiplier.value) : gross;
  const cappedBase = Math.min(base, Math.round(toCents(rates.quarterlyWageCeiling.value) / MONTHS_PER_QUARTER));
  const basic = applyRate(cappedBase, rates.baseEmployerRate.value);
  const reduction = Math.min(availableReduction, basic);
  const holiday = isBlueCollar ? applyRate(base, rates.blueCollarHolidayQuarterlyRate.value) : 0;
  return {
    base,
    employee: applyRate(base, rates.employeeRate.value),
    employer: basic - reduction + holiday + applyRate(base, extraEmployerRate),
    reduction,
    annualHolidayContribution: isBlueCollar ? applyRate(base, rates.blueCollarHolidayAnnualRate.value) : 0,
  };
}

/** Réduction mensuelle « premiers engagements » à laquelle le travailleur donne droit. */
export function firstHireMonthlyReduction(employee: Employee, on: IsoDate, law: LawConfig): Cents {
  const rule = law.employerContributions.firstHires.value.find(({ rank }) => rank === employee.firstHireRank);
  if (rule === undefined) return 0;
  if (rule.quarters !== null && quartersBetween(employee.startsOn, on) >= rule.quarters) return 0;
  return applyRate(toCents(rule.quarterlyReduction) / MONTHS_PER_QUARTER, employee.workShare);
}

// ---------------------------------------------------------------------------
// Précompte professionnel
// ---------------------------------------------------------------------------

/** Précompte annuel sur un imposable annuel (brut moins ONSS du travailleur). */
function annualWithholdingTax(taxable: Cents, expenses: Cents, law: LawConfig): Cents {
  const rates = law.withholdingTax.rates.value;
  const brackets = law.personalIncomeTax.brackets.value.map(({ upTo }, index) => ({ upTo, rate: rates[index] ?? 0 }));
  const allowance = toCents(law.personalIncomeTax.basicAllowance.value);
  return Math.max(0, progressiveAmount(taxable - expenses, brackets) - progressiveAmount(allowance, brackets));
}

function employeeAnnualWithholdingTax(taxable: Cents, law: LawConfig): Cents {
  const { professionalExpenseRate, professionalExpenseCeiling } = law.withholdingTax;
  const expenses = Math.min(
    applyRate(taxable, professionalExpenseRate.value),
    toCents(professionalExpenseCeiling.value),
  );
  return annualWithholdingTax(taxable, expenses, law);
}

export const monthlyWithholdingTax = (monthlyTaxable: Cents, law: LawConfig): Cents =>
  Math.round(employeeAnnualWithholdingTax(monthlyTaxable * MONTHS_PER_YEAR, law) / MONTHS_PER_YEAR);

/** Une prime unique s'ajoute au sommet du revenu annuel : elle subit le taux marginal. */
export function exceptionalWithholdingTax(monthlyTaxable: Cents, exceptionalTaxable: Cents, law: LawConfig): Cents {
  const annual = monthlyTaxable * MONTHS_PER_YEAR;
  return employeeAnnualWithholdingTax(annual + exceptionalTaxable, law) - employeeAnnualWithholdingTax(annual, law);
}

// ---------------------------------------------------------------------------
// Absences
// ---------------------------------------------------------------------------

/** Part du salaire à charge de l'employeur au n-ième jour calendrier de maladie. */
export function sickPayRate(
  workerStatus: WorkerStatus,
  dayOfSickness: number,
  seniorityMonths: number,
  law: LawConfig,
): Rate {
  const { blueCollar, whiteCollar, blueCollarMinSeniorityMonths } = law.sickPay;
  if (workerStatus === "blue_collar" && seniorityMonths < blueCollarMinSeniorityMonths.value) return 0;
  const tiers = (workerStatus === "blue_collar" ? blueCollar : whiteCollar).value;
  return tiers.find(({ fromDay, toDay }) => dayOfSickness >= fromDay && dayOfSickness <= toDay)?.employerRate ?? 0;
}

/** Le chômage intempéries vise les ouvriers des CP qui l'autorisent (124, 145.04). */
export const canUseWeatherUnemployment = (employee: Employee, jointCommittee: JointCommitteeConfig): boolean =>
  jointCommittee.weatherUnemploymentAllowed && employee.workerStatus === "blue_collar";

interface AttendancePay {
  readonly gross: Cents;
  readonly weatherDays: number;
}

/** Répartit le brut mensuel sur les jours de semaine du mois, puis applique les absences. */
function attendancePay(
  employee: Employee,
  monthEnd: IsoDate,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): AttendancePay {
  const month = yearMonthOf(monthEnd);
  let weekdays = 0;
  let paidDays = 0;
  let weatherDays = 0;
  for (let date = `${month}-01`; date <= monthEnd; date = addDays(date, 1)) {
    if (!isWeekday(date)) continue;
    weekdays += 1;
    if (!isEmployedOn(employee, date)) continue;

    const { absence } = employee;
    const isAbsent = absence !== null && absence.from <= date && absence.until >= date;
    const isWeatherStop =
      employee.weatherDays.includes(date) || (isAbsent && absence.kind === "weather_unemployment");
    if (isAbsent && absence.kind === "sickness") {
      const day = daysBetween(absence.from, date) + 1;
      paidDays += sickPayRate(employee.workerStatus, day, monthsBetween(employee.startsOn, absence.from), law);
    } else if (isAbsent && absence.kind === "holiday" && employee.workerStatus === "blue_collar") {
      // Jours payés par la caisse de vacances, pas par l'employeur.
    } else if (isWeatherStop && canUseWeatherUnemployment(employee, jointCommittee)) {
      weatherDays += 1;
    } else {
      paidDays += 1;
    }
  }
  return { gross: Math.round((monthlyGross(employee, jointCommittee) * paidDays) / weekdays), weatherDays };
}

// ---------------------------------------------------------------------------
// Primes annuelles
// ---------------------------------------------------------------------------

/** Part de l'année civile `year` pendant laquelle le travailleur était déjà en service, en mois entiers. */
function yearShareWorked(employee: Employee, year: number): Rate {
  const start = employee.startsOn > `${year}-01-01` ? employee.startsOn : `${year}-01-01`;
  return monthsBetween(start, `${year + 1}-01-01`) / MONTHS_PER_YEAR;
}

/** Double pécule d'un employé, acquis par le travail de l'année précédente. Zéro pour un ouvrier. */
export function doubleHolidayPay(
  employee: Employee,
  year: number,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): Cents {
  if (employee.workerStatus === "blue_collar") return 0;
  return applyRate(
    monthlyGross(employee, jointCommittee),
    law.holidays.whiteCollarDoublePayRate.value * yearShareWorked(employee, year - 1),
  );
}

export function yearEndBonus(employee: Employee, year: number, jointCommittee: JointCommitteeConfig): Cents {
  if (jointCommittee.yearEndBonusPaidBy === "sector_fund") return 0;
  const annualGross = monthlyGross(employee, jointCommittee) * MONTHS_PER_YEAR;
  return applyRate(annualGross, jointCommittee.yearEndBonusRate * yearShareWorked(employee, year));
}

// ---------------------------------------------------------------------------
// Fiche de paie
// ---------------------------------------------------------------------------

export interface Payslip {
  readonly employeeId: EntityId;
  /** Brut du mois, salaire garanti compris, hors primes annuelles. */
  readonly gross: Cents;
  readonly doubleHolidayPay: Cents;
  readonly yearEndBonus: Cents;
  readonly weatherSupplement: Cents;
  readonly employeeSocialSecurity: Cents;
  readonly withholdingTax: Cents;
  readonly net: Cents;
  readonly employerSocialSecurity: Cents;
  readonly firstHireReduction: Cents;
  readonly annualHolidayContribution: Cents;
  /** Coût total : brut, primes, supplément, ONSS patronale et vacances ouvriers. */
  readonly employerCost: Cents;
}

export function computePayslip(
  employee: Employee,
  monthEnd: IsoDate,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): Payslip {
  const { gross, weatherDays } = attendancePay(employee, monthEnd, jointCommittee, law);
  const isStillEmployed = isEmployedOn(employee, monthEnd);
  const month = monthOf(monthEnd);
  const year = yearOf(monthEnd);

  const doublePay =
    isStillEmployed && month === law.holidays.whiteCollarDoublePayMonth.value
      ? doubleHolidayPay(employee, year, jointCommittee, law)
      : 0;
  const bonus = isStillEmployed && month === MONTHS_PER_YEAR ? yearEndBonus(employee, year, jointCommittee) : 0;

  const contributionsOn = (amount: Cents, reduction: Cents): SocialContributions =>
    socialContributions(amount, employee.workerStatus, jointCommittee.extraEmployerContributionRate, reduction, law);
  const regular = contributionsOn(gross, firstHireMonthlyReduction(employee, monthEnd, law));
  const onBonus = contributionsOn(bonus, 0);
  const { whiteCollarDoublePayRate, whiteCollarDoublePayContributionShare } = law.holidays;
  const onDoublePay = applyRate(
    doublePay,
    (whiteCollarDoublePayContributionShare.value / whiteCollarDoublePayRate.value) *
      law.employerContributions.employeeRate.value,
  );

  const regularTaxable = gross - regular.employee;
  const exceptionalTaxable = doublePay - onDoublePay + bonus - onBonus.employee;
  const withholdingTax =
    monthlyWithholdingTax(regularTaxable, law) + exceptionalWithholdingTax(regularTaxable, exceptionalTaxable, law);

  const weatherSupplement = weatherDays * toCents(law.temporaryUnemployment.weatherEmployerDailySupplement.value);
  const employeeSocialSecurity = regular.employee + onBonus.employee + onDoublePay;
  const employerSocialSecurity = regular.employer + onBonus.employer;
  const annualHolidayContribution = regular.annualHolidayContribution + onBonus.annualHolidayContribution;
  const totalPay = gross + doublePay + bonus + weatherSupplement;

  return {
    employeeId: employee.id,
    gross,
    doubleHolidayPay: doublePay,
    yearEndBonus: bonus,
    weatherSupplement,
    employeeSocialSecurity,
    withholdingTax,
    net: totalPay - employeeSocialSecurity - withholdingTax,
    employerSocialSecurity,
    firstHireReduction: regular.reduction,
    annualHolidayContribution,
    employerCost: totalPay + employerSocialSecurity + annualHolidayContribution,
  };
}

export interface UsualMonthlyCost {
  readonly gross: Cents;
  readonly employerSocialSecurity: Cents;
  readonly annualHolidayContribution: Cents;
  readonly firstHireReduction: Cents;
  readonly employerCost: Cents;
}

/** Coût patronal d'un mois ordinaire, sans absence ni prime annuelle. */
export function usualMonthlyCost(
  employee: Employee,
  on: IsoDate,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): UsualMonthlyCost {
  const gross = monthlyGross(employee, jointCommittee);
  const contributions = socialContributions(
    gross,
    employee.workerStatus,
    jointCommittee.extraEmployerContributionRate,
    firstHireMonthlyReduction(employee, on, law),
    law,
  );
  return {
    gross,
    employerSocialSecurity: contributions.employer,
    annualHolidayContribution: contributions.annualHolidayContribution,
    firstHireReduction: contributions.reduction,
    employerCost: gross + contributions.employer + contributions.annualHolidayContribution,
  };
}

export interface PayrollRun {
  readonly payslips: readonly Payslip[];
  readonly netWages: Cents;
  readonly withholdingTax: Cents;
  /** Retenues des travailleurs et cotisations patronales, à verser chaque trimestre. */
  readonly socialSecurity: Cents;
  readonly annualHolidayContribution: Cents;
  readonly employerCost: Cents;
}

/** Paie de tous les travailleurs en service pendant le mois qui se termine à `monthEnd`. */
export function computePayrollRun(
  employees: readonly Employee[],
  monthEnd: IsoDate,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): PayrollRun {
  const monthStart = `${yearMonthOf(monthEnd)}-01`;
  const payslips = employees
    .filter(({ startsOn, endsOn }) => startsOn <= monthEnd && (endsOn === null || endsOn >= monthStart))
    .map((employee) => computePayslip(employee, monthEnd, jointCommittee, law));
  const total = (pick: (payslip: Payslip) => Cents): Cents => sumCents(payslips.map(pick));
  return {
    payslips,
    netWages: total((p) => p.net),
    withholdingTax: total((p) => p.withholdingTax),
    socialSecurity: total((p) => p.employeeSocialSecurity + p.employerSocialSecurity),
    annualHolidayContribution: total((p) => p.annualHolidayContribution),
    employerCost: total((p) => p.employerCost),
  };
}

export interface DirectorPayslip {
  readonly gross: Cents;
  readonly withholdingTax: Cents;
  readonly net: Cents;
}

/** Dirigeant de SRL : précompte, mais pas d'ONSS (il cotise comme indépendant). */
export function computeDirectorPayslip(gross: Cents, law: LawConfig): DirectorPayslip {
  const annual = gross * MONTHS_PER_YEAR;
  const expenses = applyRate(annual, law.withholdingTax.directorExpenseRate.value);
  const withholdingTax = Math.round(annualWithholdingTax(annual, expenses, law) / MONTHS_PER_YEAR);
  return { gross, withholdingTax, net: gross - withholdingTax };
}

// ---------------------------------------------------------------------------
// Indexation
// ---------------------------------------------------------------------------

/** Taux d'une indexation à date fixe (CP 200 : une fois par an, en janvier). */
export function scheduledIndexationRate(month: number, jointCommittee: JointCommitteeConfig, law: LawConfig): Rate {
  const { months, expectedAnnualRate } = jointCommittee.indexation;
  if (!months.includes(month)) return 0;
  return (expectedAnnualRate ?? law.wageIndexation.defaultAnnualRate.value) / months.length;
}

/** Mécanisme de l'indice pivot : une hausse fixe à chaque pivot dépassé, et le nouveau pivot. */
export function pivotIndexation(
  priceIndex: number,
  pivotIndex: number,
  law: LawConfig,
): { readonly rate: Rate; readonly nextPivot: number } {
  const step = 1 + law.wageIndexation.pivotStep.value;
  let nextPivot = pivotIndex;
  let factor = 1;
  while (priceIndex >= nextPivot) {
    nextPivot *= step;
    factor *= step;
  }
  return { rate: factor - 1, nextPivot };
}

/** Indexe un salaire ; la première indexation d'un cycle plafonné ignore la part au-delà du plafond. */
export function indexEmployee(
  employee: Employee,
  rate: Rate,
  on: IsoDate,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): Employee {
  const { cappedCycleStarts, cappedMonthlyWage } = law.wageIndexation;
  const cycleStart = cappedCycleStarts.value.filter((start) => start <= on).at(-1);
  const isCapped =
    cycleStart !== undefined && (employee.lastIndexedOn === null || employee.lastIndexedOn < cycleStart);

  const monthly = fullTimeMonthlyGross(employee, jointCommittee);
  const indexedPart = isCapped ? Math.min(monthly, toCents(cappedMonthlyWage.value)) : monthly;
  return {
    ...employee,
    grossRate: Math.round(employee.grossRate * (1 + (rate * indexedPart) / monthly)),
    lastIndexedOn: on,
  };
}

// ---------------------------------------------------------------------------
// Licenciement
// ---------------------------------------------------------------------------

export function noticeWeeks(seniorityMonths: number, law: LawConfig): number {
  const tier = law.dismissal.noticeWeeks.value.filter(({ fromMonths }) => fromMonths <= seniorityMonths).at(-1);
  return Math.min(tier?.weeks ?? 0, law.dismissal.maxNoticeWeeks.value);
}

/** Préavis dû par un travailleur qui démissionne. */
export const resignationNoticeWeeks = (seniorityMonths: number, law: LawConfig): number =>
  law.dismissal.resignationNoticeWeeks.value.filter(({ fromMonths }) => fromMonths <= seniorityMonths).at(-1)?.weeks ?? 0;

export interface DismissalIndemnity {
  readonly weeks: number;
  readonly gross: Cents;
  readonly employeeSocialSecurity: Cents;
  readonly withholdingTax: Cents;
  readonly net: Cents;
  readonly employerSocialSecurity: Cents;
  readonly employerCost: Cents;
}

/** Coût d'une rupture immédiate, sans préavis presté. */
export function dismissalIndemnity(
  employee: Employee,
  on: IsoDate,
  jointCommittee: JointCommitteeConfig,
  law: LawConfig,
): DismissalIndemnity {
  const weeks = noticeWeeks(monthsBetween(employee.startsOn, on), law);
  const annualGross = monthlyGross(employee, jointCommittee) * MONTHS_PER_YEAR;
  const gross = Math.round((annualGross * weeks) / WEEKS_PER_YEAR);
  // Le plafond salarial, prévu pour un salaire trimestriel, n'est pas appliqué à l'indemnité.
  const { baseEmployerRate, blueCollarBaseMultiplier, employeeRate } = law.employerContributions;
  const baseOf = (amount: Cents): Cents =>
    employee.workerStatus === "blue_collar" ? applyRate(amount, blueCollarBaseMultiplier.value) : amount;
  const employeeSocialSecurity = applyRate(baseOf(gross), employeeRate.value);
  const employerSocialSecurity = applyRate(
    baseOf(gross),
    baseEmployerRate.value + jointCommittee.extraEmployerContributionRate,
  );
  const monthly = monthlyGross(employee, jointCommittee);
  const monthlyTaxable = monthly - applyRate(baseOf(monthly), employeeRate.value);
  const withholdingTax = exceptionalWithholdingTax(monthlyTaxable, gross - employeeSocialSecurity, law);
  return {
    weeks,
    gross,
    employeeSocialSecurity,
    withholdingTax,
    net: gross - employeeSocialSecurity - withholdingTax,
    employerSocialSecurity,
    employerCost: gross + employerSocialSecurity,
  };
}

// ---------------------------------------------------------------------------
// Dimona
// ---------------------------------------------------------------------------

/** La Dimona doit être faite au plus tard le jour de l'entrée en service. */
export const isDimonaCompliant = (employee: Employee): boolean =>
  employee.dimonaFiledOn !== null && employee.dimonaFiledOn <= employee.startsOn;

export interface DimonaExposure {
  readonly undeclaredEmployeeIds: readonly EntityId[];
  readonly minimumCost: Cents;
  readonly maximumCost: Cents;
  /** Coût moyen par mois, probabilité de contrôle comprise. */
  readonly expectedMonthlyCost: Cents;
}

/** Une Dimona tardive reste une infraction, mais seul un travailleur encore non déclaré est sanctionné. */
const undeclaredOn = (employees: readonly Employee[], on: IsoDate): readonly Employee[] =>
  employees.filter(
    (employee) => isEmployedOn(employee, on) && (employee.dimonaFiledOn === null || employee.dimonaFiledOn > on),
  );

export function dimonaExposure(employees: readonly Employee[], on: IsoDate, law: LawConfig): DimonaExposure {
  const undeclared = undeclaredOn(employees, on);
  const minimumCost = dimonaSanction(employees, on, 0, law).total;
  const maximumCost = dimonaSanction(employees, on, 1, law).total;
  return {
    undeclaredEmployeeIds: undeclared.map(({ id }) => id),
    minimumCost,
    maximumCost,
    expectedMonthlyCost: applyRate(
      (minimumCost + maximumCost) / 2,
      law.compliance.onssInspectionMonthlyProbability.value,
    ),
  };
}

export interface DimonaSanction {
  readonly fine: Cents;
  readonly solidarityContribution: Cents;
  readonly total: Cents;
}

/** Sanction lors d'un contrôle. `severity` va de 0 (amende minimale) à 1 (maximale). */
export function dimonaSanction(
  employees: readonly Employee[],
  on: IsoDate,
  severity: Rate,
  law: LawConfig,
): DimonaSanction {
  const count = undeclaredOn(employees, on).length;
  const minimum = toCents(law.compliance.dimonaFineMin.value);
  const maximum = toCents(law.compliance.dimonaFineMax.value);
  const fine = count * Math.round(minimum + (maximum - minimum) * severity);
  const solidarityContribution = count * toCents(law.compliance.dimonaSolidarityContribution.value);
  return { fine, solidarityContribution, total: fine + solidarityContribution };
}
