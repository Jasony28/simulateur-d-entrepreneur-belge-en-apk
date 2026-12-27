import type { Cents, IsoDate, VatTreatment, YearMonth } from "../types/game";

const euros = new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const exactEuros = new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" });
const numbers = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 0 });
const percents = new Intl.NumberFormat("fr-BE", { style: "percent", maximumFractionDigits: 0 });
const inUtc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-BE", { ...options, timeZone: "UTC" });
const longDate = inUtc({ weekday: "short", day: "numeric", month: "long", year: "numeric" });
const shortDate = inUtc({ day: "numeric", month: "short" });
const shortDateWithYear = inUtc({ day: "numeric", month: "short", year: "numeric" });

const toDate = (date: IsoDate): Date => new Date(`${date}T00:00:00Z`);

const monthOnly = inUtc({ month: "short" });
const monthWithYear = inUtc({ month: "long", year: "numeric" });
export const formatShortMonth = (month: YearMonth): string => monthOnly.format(toDate(`${month}-01`)).replace(".", "");
export const formatMonth = (month: YearMonth): string => monthWithYear.format(toDate(`${month}-01`));
/** Graduation d'axe : « 500 € », puis « 12 k€ », avec une espace insécable. */
export const formatCompactEuros = (euros: number): string =>
  Math.abs(euros) < 1000 ? `${euros}\u00a0€` : `${formatRate(euros / 1000)}\u00a0k€`;

export const formatMoney = (cents: Cents): string => euros.format(Math.round(cents / 100) + 0);
export const formatExactMoney = (cents: Cents): string => exactEuros.format(cents / 100);
export const formatNumber = (value: number): string => numbers.format(value);
const decimals = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 1 });
export const formatRate = (value: number): string => decimals.format(value);
export const formatPercent = (rate: number): string => percents.format(rate);
export const formatLongDate = (date: IsoDate): string => longDate.format(toDate(date));
export const formatDate = (date: IsoDate): string => shortDate.format(toDate(date));
export const formatDateWithYear = (date: IsoDate): string => shortDateWithYear.format(toDate(date));

const countries = new Intl.DisplayNames("fr-BE", { type: "region" });
export const countryLabel = (code: string): string => countries.of(code) ?? code;

export const vatLabels: Readonly<Record<VatTreatment, string>> = {
  standard_21: "TVA 21 %",
  renovation_6: "TVA 6 %",
  reverse_charge: "Autoliquidation, TVA due par le client",
  intra_eu_reverse_charge: "Autoliquidation intracommunautaire",
  oss: "Guichet unique OSS",
  franchise: "Franchise de TVA",
};
