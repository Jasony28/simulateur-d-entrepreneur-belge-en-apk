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
  const easter = easterSunday(Number(date.slice(0, 4)));
  return law.publicHolidays.easterOffsets.value.some((offset) => addDays(easter, offset) === date);
}

export function isBusinessDay(date: IsoDate, law: LawConfig): boolean {
  const weekday = toUtc(date).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !isPublicHoliday(date, law);
}
