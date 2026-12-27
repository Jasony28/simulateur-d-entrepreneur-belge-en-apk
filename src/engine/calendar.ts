import type { IsoDate, LawConfig, YearMonth } from "../types/game";

const DAY_MS = 86_400_000;

const toUtc = (date: IsoDate): Date => new Date(`${date}T00:00:00Z`);
const toIso = (date: Date): IsoDate => date.toISOString().slice(0, 10);

export const addDays = (date: IsoDate, days: number): IsoDate =>
  toIso(new Date(toUtc(date).getTime() + days * DAY_MS));

/** Ajoute des mois en visant `anchorDay`, ramené au dernier jour des mois trop courts. */
export function addMonths(date: IsoDate, months: number, anchorDay: number): IsoDate {
  const from = toUtc(date);
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toIso(new Date(Date.UTC(year, month, Math.min(anchorDay, lastDay))));
}

export const yearMonthOf = (date: IsoDate): YearMonth => date.slice(0, 7);

export const isMonthEnd = (date: IsoDate): boolean => yearMonthOf(addDays(date, 1)) !== yearMonthOf(date);

export const isQuarterEnd = (date: IsoDate): boolean => isMonthEnd(date) && monthOf(date) % 3 === 0;

export const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** 1 = janvier. */
export const monthOf = (date: IsoDate): number => Number(date.slice(5, 7));

export const isWeekday = (date: IsoDate): boolean => {
  const weekday = toUtc(date).getUTCDay();
  return weekday !== 0 && weekday !== 6;
};

export const daysBetween = (from: IsoDate, to: IsoDate): number =>
  Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / DAY_MS);

/** Mois entiers écoulés entre deux dates, jamais négatif. */
export function monthsBetween(from: IsoDate, to: IsoDate): number {
  const months = (yearOf(to) - yearOf(from)) * 12 + monthOf(to) - monthOf(from);
  return Math.max(0, to.slice(8) < from.slice(8) ? months - 1 : months);
}

/** Nombre de trimestres civils entre deux dates : 0 si elles sont dans le même. */
export const quartersBetween = (from: IsoDate, to: IsoDate): number =>
  (yearOf(to) - yearOf(from)) * 4 + Math.ceil(monthOf(to) / 3) - Math.ceil(monthOf(from) / 3);

/** Dimanche de Pâques, algorithme grégorien de Meeus/Jones/Butcher. */
export function easterSunday(year: number): IsoDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toIso(new Date(Date.UTC(year, month - 1, day)));
}

export function isPublicHoliday(date: IsoDate, law: LawConfig): boolean {
  if (law.publicHolidays.fixed.value.includes(date.slice(5))) return true;
  const easter = easterSunday(yearOf(date));
  return law.publicHolidays.easterOffsets.value.some((offset) => addDays(easter, offset) === date);
}

export function isBusinessDay(date: IsoDate, law: LawConfig): boolean {
  return isWeekday(date) && !isPublicHoliday(date, law);
}

/** Premier jour ouvrable à partir de `date`, compris. */
export function nextBusinessDay(date: IsoDate, law: LawConfig): IsoDate {
  let day = date;
  while (!isBusinessDay(day, law)) day = addDays(day, 1);
  return day;
}

export const monthEndOf = (date: IsoDate): IsoDate => addMonths(date, 0, 31);

/** Jours ouvrables entre deux dates comprises. */
export function businessDaysIn(from: IsoDate, until: IsoDate, law: LawConfig): number {
  let count = 0;
  for (let day = from; day <= until; day = addDays(day, 1)) if (isBusinessDay(day, law)) count += 1;
  return count;
}
