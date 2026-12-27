import type { Cents, Euros, Rate, TaxBracket } from "../types/game";

export const toCents = (euros: Euros): Cents => Math.round(euros * 100);

export const applyRate = (amount: Cents, rate: Rate): Cents => Math.round(amount * rate);

export const sumCents = (amounts: readonly Cents[]): Cents => amounts.reduce((total, amount) => total + amount, 0);

/** Impôt ou cotisation par tranches : chaque taux ne vise que la part comprise dans sa tranche. */
export function progressiveAmount(base: Cents, brackets: readonly TaxBracket[]): Cents {
  let total = 0;
  let floor = 0;
  for (const bracket of brackets) {
    if (base <= floor) break;
    const ceiling = bracket.upTo === null ? Infinity : toCents(bracket.upTo);
    total += (Math.min(base, ceiling) - floor) * bracket.rate;
    floor = ceiling;
  }
  return Math.round(total);
}
