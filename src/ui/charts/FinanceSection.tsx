import { lazy, Suspense, useState } from "react";
import { chartMonths, MONTHS_BEFORE_CHARTS } from "../../engine/charts";
import { Segmented } from "../components/controls";
import { Empty, Section } from "../components/layout";
import { useGame } from "../useGame";

// Recharts est lourd : il se charge à la première ouverture de cet écran, depuis l'APK.
const FinanceCharts = lazy(() => import("./FinanceCharts"));

const PERIODS = [
  { value: "6", label: "6 mois" },
  { value: "12", label: "12 mois" },
] as const;

export function FinanceSection() {
  const { game } = useGame();
  const [period, setPeriod] = useState<"6" | "12">("6");
  const months = chartMonths(game, Number(period));
  return (
    <Section title="Évolution mensuelle">
      {months.length === 0 ? (
        <Empty>
          Les graphiques apparaissent après {MONTHS_BEFORE_CHARTS} mois clôturés. Mois clôturés : {game.monthlyMetrics.length}.
        </Empty>
      ) : (
        <>
          <Segmented label="Période" options={PERIODS} value={period} onChange={setPeriod} />
          <Suspense fallback={<div className="h-[560px]" />}>
            <FinanceCharts months={months} />
          </Suspense>
        </>
      )}
    </Section>
  );
}
