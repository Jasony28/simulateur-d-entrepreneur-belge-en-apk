/** Coûts horaires, primes et kilomètres du nettoyage. Aucun taux ici : tout vient de la loi et des données. */
import type { CleaningConfig, CleaningService, CleaningSite, PremiumKind } from "../../types/cleaning";
import type { Cents, GameState, LawConfig, Rate } from "../../types/game";
import {
  exceptionalWithholdingTax,
  fullTimeMonthlyGross,
  isEmployedOn,
  socialContributions,
} from "../belgianPayroll";
import { applyRate, toCents } from "../money";
import { marketGross } from "../staffing";
import { addAccruals, addLiability, recordExpense, type EngineConfig } from "../state";
import { BUSINESS_DAYS_PER_MONTH, ownsAsset, WEEKS_PER_MONTH } from "./core";
import type { SiteTravel } from "./planning";

export const HOURS_PER_DAY = 7.4;

/** Brut horaire moyen de l'équipe, ou barème d'embauche s'il n'y a personne. */
export function averageHourlyGross(state: GameState, { sector }: EngineConfig): number {
  const team = state.employees.filter((employee) => isEmployedOn(employee, state.currentDate));
  const share = team.reduce((total, { workShare }) => total + workShare, 0);
  if (share > 0) return team.reduce((total, { grossRate, workShare }) => total + grossRate * workShare, 0) / share;
  const category = sector.jointCommittee.wageCategories[0];
  return category === undefined ? 0 : marketGross(category, sector.jointCommittee) * state.wageIndexFactor;
}

/** Coût patronal d'un euro brut, cotisations et vacances comprises. */
export function employerMultiplier({ law, sector }: EngineConfig): number {
  const unit = 100_000;
  const { workerStatus, extraEmployerContributionRate } = sector.jointCommittee;
  const { employer, annualHolidayContribution } = socialContributions(unit, workerStatus, extraEmployerContributionRate, 0, law);
  return (unit + employer + annualHolidayContribution) / unit;
}

/** Chèques-repas obligatoires, entretien des tenues et trajet domicile, par heure payée. */
function hourlyAllowances(state: GameState, deep: CleaningConfig, law: LawConfig): Cents {
  const { mealVoucherEmployerShare, workwearWeeklyAllowance, carAllowancePerKm } = law.cleaning;
  const perDay =
    mealVoucherEmployerShare.value + workwearWeeklyAllowance.value / 5 + deep.settings.travel.commuteKilometres * carAllowancePerKm.value;
  return (toCents(perDay) / HOURS_PER_DAY) * state.wageIndexFactor;
}

/** Une heure payée, chargée, avec les indemnités obligatoires et le temps perdu au pointage. */
export function loadedHourlyCost(state: GameState, deep: CleaningConfig, config: EngineConfig): Cents {
  const base = averageHourlyGross(state, config) * employerMultiplier(config) + hourlyAllowances(state, deep, config.law);
  const leak = (state.cleaning?.leakMinutes ?? 0) / 60 / HOURS_PER_DAY;
  return base * (1 + leak) / config.sector.market.productiveShare;
}

// ---------------------------------------------------------------------------
// Primes
// ---------------------------------------------------------------------------

const SECOND_WEEKEND_VISIT = 0.85;

interface SitePremium {
  readonly kind: PremiumKind;
  /** Part des heures du chantier concernée. */
  readonly share: Rate;
}

/** Primes dues sur un chantier selon son créneau et sa pénibilité. Deux passages par week-end : un dimanche. */
function sitePremiums(site: CleaningSite, service: CleaningService, deep: CleaningConfig): readonly SitePremium[] {
  const slotPremium = deep.slots.find(({ id }) => id === site.slot)?.premium ?? null;
  const premiums: SitePremium[] = service.premium === null ? [] : [{ kind: service.premium, share: 1 }];
  if (slotPremium === null) return premiums;
  if (slotPremium !== "saturday" || site.visitsPerWeek < 2) return [...premiums, { kind: slotPremium, share: 1 }];
  return [...premiums, { kind: "saturday", share: SECOND_WEEKEND_VISIT }, { kind: "sunday", share: 1 - SECOND_WEEKEND_VISIT }];
}

/** Supplément brut par heure pour une prime. */
export function premiumPerHour(kind: PremiumKind, hourlyGross: Cents, { law }: EngineConfig, wageIndexFactor: number): Cents {
  const rules = law.cleaning;
  switch (kind) {
    case "night":
      return toCents(rules.nightPremiumPerHour.value) * wageIndexFactor;
    case "saturday":
      return hourlyGross * rules.saturdayPremiumRate.value;
    case "sunday":
      return hourlyGross * rules.sundayPremiumRate.value;
    case "extreme":
      return hourlyGross * rules.extremePremiumRate.value;
  }
}

/** Brut des primes pour des heures prestées sur un chantier. */
export function premiumGross(
  state: GameState,
  site: CleaningSite,
  service: CleaningService,
  hours: number,
  deep: CleaningConfig,
  config: EngineConfig,
): Cents {
  const hourly = averageHourlyGross(state, config);
  return Math.round(
    sitePremiums(site, service, deep).reduce(
      (total, { kind, share }) => total + premiumPerHour(kind, hourly, config, state.wageIndexFactor) * hours * share,
      0,
    ),
  );
}

// ---------------------------------------------------------------------------
// Kilomètres
// ---------------------------------------------------------------------------

/** Coût d'un kilomètre entre chantiers : utilitaire badgé, voiture du travailleur indemnisée ou vélo. */
export function costPerKilometre(state: GameState, { isBike }: Pick<SiteTravel, "isBike">, deep: CleaningConfig, law: LawConfig): Cents {
  const { carAllowancePerKm, bicycleAllowancePerKm } = law.cleaning;
  if (isBike) return bicycleAllowancePerKm.value * 100;
  if (!ownsAsset(state, "van")) return carAllowancePerKm.value * 100;
  const wear = deep.facilities.find(({ id }) => id === state.cleaning?.facility.id)?.vehicleWear ?? 1;
  return deep.settings.travel.vehicleCostPerKm * 100 * wear;
}

// ---------------------------------------------------------------------------
// Paie complémentaire
// ---------------------------------------------------------------------------

/** Paie un supplément brut avec la paie du mois : cotisations, précompte au taux marginal et charge complète. */
export function payExtraWages(state: GameState, gross: Cents, label: string, config: EngineConfig): GameState {
  if (gross <= 0) return state;
  const { law, sector } = config;
  const { jointCommittee } = sector;
  const contributions = socialContributions(gross, jointCommittee.workerStatus, jointCommittee.extraEmployerContributionRate, 0, law);
  const team = state.employees.filter((employee) => isEmployedOn(employee, state.currentDate));
  const people = Math.max(1, team.length);
  const share = team.reduce((total, { workShare }) => total + workShare, 0) / people || 1;
  const usual = applyRate(
    fullTimeMonthlyGross({ workerStatus: jointCommittee.workerStatus, grossRate: averageHourlyGross(state, config) }, jointCommittee),
    share * (1 - law.employerContributions.employeeRate.value),
  );
  // Le supplément se répartit entre les travailleurs : chacun reste dans sa tranche.
  const taxable = Math.round((gross - contributions.employee) / people);
  const withholdingTax = exceptionalWithholdingTax(usual, taxable, law) * people;
  const net = gross - contributions.employee - withholdingTax;
  const owed = addLiability(state, "wages", label, net, state.currentDate);
  const accrued = addAccruals(owed, {
    withholdingTax,
    socialSecurity: contributions.employee + contributions.employer,
    holidayContribution: contributions.annualHolidayContribution,
  });
  return recordExpense(accrued, gross + contributions.employer + contributions.annualHolidayContribution);
}

/** Verse une somme exonérée : indemnité de trajet, tenue, chèque-repas, éco-chèque. */
export const payAllowance = (state: GameState, amount: Cents, label: string): GameState =>
  amount <= 0 ? state : recordExpense(addLiability(state, "wages", label, amount, state.currentDate), amount);

/** Heures payées par mois à toute l'équipe. */
export const monthlyPaidHours = (state: GameState, { sector }: EngineConfig): number =>
  state.employees
    .filter((employee) => isEmployedOn(employee, state.currentDate))
    .reduce((total, { workShare }) => total + workShare * sector.jointCommittee.weeklyHours * WEEKS_PER_MONTH, 0);

export const workdaysPaid = (state: GameState): number =>
  state.employees
    .filter((employee) => isEmployedOn(employee, state.currentDate))
    .reduce((total, { workShare }) => total + workShare * BUSINESS_DAYS_PER_MONTH, 0);
