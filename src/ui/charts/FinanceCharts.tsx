import { useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import { axisTicks, type ChartMonth } from "../../engine/charts";
import { toCents } from "../../engine/money";
import { formatCompactEuros, formatMoney, formatMonth, formatShortMonth } from "../format";

type SeriesKey = Exclude<keyof ChartMonth, "month">;

interface Series {
  readonly key: SeriesKey;
  readonly label: string;
  readonly color: string;
  readonly mark: "line" | "bar";
}

// Bleu : montants bruts ou facturés. Vert : argent réel. Orange : résultat. Contrôlés pour le daltonisme.
const BLUE = "#3f6fb0";
const GREEN = "#1f8a5b";
const ORANGE = "#c2621b";
const GRID = "#e4e9e7";
const AXIS_TEXT = { fontSize: 12, fill: "#55646c" };

const CASH: readonly Series[] = [
  { key: "bankBalance", label: "Solde bancaire brut", color: BLUE, mark: "line" },
  { key: "availableCash", label: "Réellement disponible", color: GREEN, mark: "line" },
];
const ACTIVITY: readonly Series[] = [
  { key: "invoiced", label: "Facturé HTVA", color: BLUE, mark: "bar" },
  { key: "collected", label: "Encaissé TVAC", color: GREEN, mark: "bar" },
  { key: "netResult", label: "Résultat net", color: ORANGE, mark: "line" },
];

export default function FinanceCharts({ months }: { readonly months: readonly ChartMonth[] }) {
  return (
    <>
      <ChartFrame title="Trésorerie en fin de mois" series={CASH} months={months}>
        {(shared) => (
          <LineChart data={[...months]} margin={MARGIN}>
            {shared}
            {CASH.map((series) => lineOf(series))}
          </LineChart>
        )}
      </ChartFrame>
      <ChartFrame title="Facturé, encaissé, résultat" series={ACTIVITY} months={months}>
        {(shared) => (
          <ComposedChart data={[...months]} margin={MARGIN} barGap={2} barCategoryGap="22%">
            {shared}
            {ACTIVITY.filter(({ mark }) => mark === "bar").map(({ key, color }) => (
              <Bar key={key} dataKey={key} fill={color} maxBarSize={18} radius={[3, 3, 0, 0]} isAnimationActive={false} />
            ))}
            {ACTIVITY.filter(({ mark }) => mark === "line").map((series) => lineOf(series))}
          </ComposedChart>
        )}
      </ChartFrame>
    </>
  );
}

/** La bulle se place sur la légende, qu'elle répète, pour laisser les courbes visibles. */
const READOUT_TOP = -92;
const MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };

const lineOf = ({ key, color }: Series) => (
  <Line
    key={key}
    dataKey={key}
    stroke={color}
    strokeWidth={2}
    strokeLinecap="round"
    dot={{ r: 4, fill: color, stroke: "#ffffff", strokeWidth: 2 }}
    activeDot={{ r: 6, fill: color, stroke: "#ffffff", strokeWidth: 2 }}
    isAnimationActive={false}
  />
);

interface ChartFrameProps {
  readonly title: string;
  readonly series: readonly Series[];
  readonly months: readonly ChartMonth[];
  readonly children: (shared: React.ReactNode) => React.ReactElement;
}

/** Titre, légende, axes communs et tableau des mêmes chiffres. */
function ChartFrame({ title, series, months, children }: ChartFrameProps) {
  const [isTable, setIsTable] = useState(false);
  const ticks = axisTicks(months.flatMap((month) => series.map(({ key }) => month[key])));
  const domain: [number, number] = [ticks[0] ?? 0, ticks.at(-1) ?? 0];
  return (
    <figure className="mt-5">
      <figcaption className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-semibold">{title}</span>
        <button
          type="button"
          aria-pressed={isTable}
          onClick={() => setIsTable(!isTable)}
          className="min-h-11 shrink-0 px-1 text-sm font-semibold text-accent"
        >
          {isTable ? "Graphique" : "Tableau"}
        </button>
      </figcaption>
      {isTable ? (
        <MonthTable series={series} months={months} />
      ) : (
        <>
          <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1">
            {series.map(({ key, label, color, mark }) => (
              <li key={key} className="flex items-center gap-1.5 text-sm text-muted">
                <Swatch color={color} mark={mark} />
                {label}
              </li>
            ))}
          </ul>
          <div className="h-52" role="img" aria-label={`${title}. Les chiffres sont dans le tableau.`}>
            <ResponsiveContainer width="100%" height="100%">
              {children([
                <CartesianGrid key="grid" vertical={false} stroke={GRID} />,
                <XAxis key="x" dataKey="month" tickFormatter={formatShortMonth} tick={AXIS_TEXT} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={6} />,
                <YAxis key="y" width={52} domain={domain} ticks={[...ticks]} tickFormatter={formatCompactEuros} tick={AXIS_TEXT} tickLine={false} axisLine={false} />,
                <ReferenceLine key="zero" y={0} stroke="#8c9ba2" />,
                <Tooltip key="tooltip" position={{ y: READOUT_TOP }} allowEscapeViewBox={{ y: true }} cursor={{ stroke: "#8c9ba2", fill: "#1d283010" }} content={(props) => <Readout {...props} series={series} />} />,
              ])}
            </ResponsiveContainer>
          </div>
        </>
      )}
    </figure>
  );
}

const Swatch = ({ color, mark }: Pick<Series, "color" | "mark">) => (
  <span
    aria-hidden="true"
    className={mark === "bar" ? "size-2.5 rounded-[2px]" : "h-0.5 w-4 rounded-full"}
    style={{ backgroundColor: color }}
  />
);

type ReadoutProps = Pick<TooltipContentProps, "active" | "payload"> & { readonly series: readonly Series[] };

function Readout({ active, payload, series }: ReadoutProps) {
  const month = payload?.[0]?.payload as ChartMonth | undefined;
  if (!active || month === undefined) return null;
  return (
    <div className="rounded-md border border-line bg-card px-3 py-2 text-sm">
      <p className="mb-1 text-muted">{formatMonth(month.month)}</p>
      {series.map(({ key, label, color }) => (
        <p key={key} className="flex items-center gap-2">
          <Swatch color={color} mark="line" />
          <strong className="font-semibold">{formatMoney(toCents(month[key]))}</strong>
          <span className="text-muted">{label}</span>
        </p>
      ))}
    </div>
  );
}

const MonthTable = ({ series, months }: Pick<ChartFrameProps, "series" | "months">) => (
  <table className="w-full text-sm">
    <thead>
      <tr className="border-b border-ink align-bottom">
        <th className="py-1.5 text-left font-semibold">Mois</th>
        {series.map(({ key, label }) => (
          <th key={key} className="py-1.5 pl-2 text-right font-semibold">
            {label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {[...months].reverse().map((month) => (
        <tr key={month.month} className="border-b border-line">
          <th scope="row" className="py-1.5 text-left font-normal whitespace-nowrap">
            {formatShortMonth(month.month)} {month.month.slice(0, 4)}
          </th>
          {series.map(({ key }) => (
            <td key={key} className={`py-1.5 pl-2 text-right whitespace-nowrap ${month[key] < 0 ? "text-danger" : ""}`}>
              {formatMoney(toCents(month[key]))}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);
