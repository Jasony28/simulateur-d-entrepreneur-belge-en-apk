/** Bilan d'une année civile, déduit de l'état : rien n'est enregistré en plus. */
import type { Cents, GameState, MonthlyMetrics, YearMonth } from "../types/game";
import { yearOf } from "./calendar";
import { sumCents } from "./money";
import { currentStaff } from "./staffing";

export type YearGrade = "A" | "B" | "C" | "D" | "E";

export interface YearReview {
  readonly year: number;
  readonly months: readonly { readonly month: YearMonth; readonly revenue: Cents }[];
  readonly revenue: Cents;
  readonly previousRevenue: Cents | null;
  readonly result: Cents;
  readonly best: YearMonth;
  readonly grade: YearGrade;
  readonly comment: string;
  readonly badges: number;
  readonly projects: number;
  /** null pour une année ancienne : les factures et l'équipe d'alors ne sont plus connues. */
  readonly topCustomer: { readonly name: string; readonly revenue: Cents } | null;
  readonly personOfTheYear: string | null;
}

const GRADES: readonly { readonly grade: YearGrade; readonly margin: number; readonly comment: string }[] = [
  { grade: "A", margin: 0.2, comment: "Votre comptable a souri. Il nie." },
  { grade: "B", margin: 0.08, comment: "Une vraie entreprise, avec de vrais bénéfices et de vrais impôts." },
  { grade: "C", margin: 0, comment: "Vous n'avez rien perdu. Certains en font un métier." },
  { grade: "D", margin: -0.1, comment: "Beaucoup de travail pour un résultat modeste, et négatif." },
  { grade: "E", margin: -Infinity, comment: "L'année fut riche. Pas vous." },
];

const monthsOf = (state: GameState, year: number): readonly MonthlyMetrics[] => state.monthlyMetrics.filter(({ month }) => month.startsWith(`${year}-`));

/** Années closes, de la plus récente à la plus ancienne. */
export const reviewedYears = ({ monthlyMetrics }: GameState): readonly number[] =>
  monthlyMetrics.filter(({ month }) => month.endsWith("-12")).map(({ month }) => Number(month.slice(0, 4))).reverse();

export function yearReview(state: GameState, year: number): YearReview | null {
  const months = monthsOf(state, year);
  const best = [...months].sort((a, b) => b.invoicedRevenue - a.invoicedRevenue)[0];
  if (best === undefined || !reviewedYears(state).includes(year)) return null;
  const revenue = sumCents(months.map(({ invoicedRevenue }) => invoicedRevenue));
  const result = sumCents(months.map(({ operatingResult }) => operatingResult));
  const earlier = monthsOf(state, year - 1);
  const margin = revenue > 0 ? result / revenue : result < 0 ? -1 : 0;
  const { grade, comment } = GRADES.find((item) => margin >= item.margin) ?? GRADES[GRADES.length - 1]!;
  const isLatest = reviewedYears(state)[0] === year;
  return {
    year,
    months: months.map(({ month, invoicedRevenue }) => ({ month, revenue: invoicedRevenue })),
    revenue,
    previousRevenue: earlier.length === 0 ? null : sumCents(earlier.map(({ invoicedRevenue }) => invoicedRevenue)),
    result,
    best: best.month,
    grade,
    comment,
    badges: state.life.badges.filter(({ earnedOn }) => yearOf(earnedOn) === year).length,
    projects: state.projects.delivered.filter(({ deliveredOn }) => yearOf(deliveredOn) === year).length,
    topCustomer: isLatest ? topCustomerOf(state, year) : null,
    personOfTheYear: isLatest ? personOf(state, year) : null,
  };
}

function topCustomerOf(state: GameState, year: number): YearReview["topCustomer"] {
  const totals = new Map<string, Cents>();
  for (const { customerId, issuedOn, netAmount } of state.invoices) {
    if (yearOf(issuedOn) === year) totals.set(customerId, (totals.get(customerId) ?? 0) + netAmount);
  }
  const [id, revenue] = [...totals].sort((a, b) => b[1] - a[1])[0] ?? [];
  const name = state.customers.find((customer) => customer.id === id)?.name;
  return name === undefined || revenue === undefined || revenue <= 0 ? null : { name, revenue };
}

/** Le meilleur métier et le meilleur moral, parmi ceux qui étaient là pendant l'année. */
const personOf = (state: GameState, year: number): string | null =>
  [...currentStaff(state)].filter(({ startsOn }) => yearOf(startsOn) <= year).sort((a, b) => b.skill + b.morale - (a.skill + a.morale))[0]?.name ?? null;
