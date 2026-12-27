/** Séries des graphiques, en euros, tirées des mois clôturés. */
import type { Cents, GameState, YearMonth } from "../types/game";

/** Avant deux mois clôturés, il n'y a pas d'évolution à montrer. */
export const MONTHS_BEFORE_CHARTS = 2;

export interface ChartMonth {
  readonly month: YearMonth;
  readonly bankBalance: number;
  readonly availableCash: number;
  readonly invoiced: number;
  readonly collected: number;
  readonly netResult: number;
}

const inEuros = (cents: Cents): number => Math.round(cents / 100);

/** Les `count` derniers mois clôturés, du plus ancien au plus récent ; vide s'il est trop tôt. */
export function chartMonths({ monthlyMetrics }: GameState, count: number): readonly ChartMonth[] {
  if (monthlyMetrics.length < MONTHS_BEFORE_CHARTS) return [];
  return monthlyMetrics.slice(-count).map((metrics) => ({
    month: metrics.month,
    bankBalance: inEuros(metrics.closingBankBalance),
    availableCash: inEuros(metrics.closingAvailableCash),
    invoiced: inEuros(metrics.invoicedRevenue),
    collected: inEuros(metrics.collectedRevenue),
    netResult: inEuros(metrics.netResult),
  }));
}

/** Graduations rondes qui couvrent les valeurs et zéro. */
export function axisTicks(values: readonly number[]): readonly number[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const roughStep = Math.max(high - low, 100) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 5].find((factor) => factor * magnitude >= roughStep) ?? 10) * magnitude;
  const first = Math.floor(low / step);
  const last = Math.max(first + 1, Math.ceil(high / step));
  // `+ 0` évite le zéro négatif.
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step + 0);
}
