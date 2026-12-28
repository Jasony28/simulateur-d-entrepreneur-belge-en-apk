import { useState, type ComponentType } from "react";
import { cleaningKpis } from "../../engine/cleaning/audit";
import { yearEndProvision } from "../../engine/cleaning";
import { openTenders } from "../../engine/cleaning/tenders";
import { Button } from "../components/controls";
import { Row, Section, Sheet } from "../components/layout";
import { formatExactMoney, formatMoney, formatPercent } from "../format";
import { AuditSheet } from "./AuditSheet";
import { ClockingSheet } from "./ClockingSheet";
import { LogisticsSheet } from "./LogisticsSheet";
import { PlanningSheet } from "./PlanningSheet";
import { SpecialtiesSheet } from "./SpecialtiesSheet";
import { TendersSheet } from "./TendersSheet";
import { WorkforceSheet } from "./WorkforceSheet";
import { useCleaning } from "./parts";

export interface PanelProps {
  readonly onClose: () => void;
}

const PANELS = {
  audit: { label: "Audit chantiers", Panel: AuditSheet },
  planning: { label: "Planning et zones", Panel: PlanningSheet },
  clocking: { label: "Pointage", Panel: ClockingSheet },
  logistics: { label: "Stock et dépôt", Panel: LogisticsSheet },
  workforce: { label: "Renforts et avantages", Panel: WorkforceSheet },
  specialties: { label: "Spécialités", Panel: SpecialtiesSheet },
  tenders: { label: "Appels d'offres publics", Panel: TendersSheet },
} as const satisfies Record<string, { readonly label: string; readonly Panel: ComponentType<PanelProps> }>;

type PanelId = keyof typeof PANELS;

const orDash = (value: number | null, format: (value: number) => string): string => (value === null ? "—" : format(value));

/** Tableau de bord du nettoyage : indicateurs du métier et accès à chaque module. Absent des autres secteurs. */
export function CleaningHub() {
  const context = useCleaning();
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [showsAll, setShowsAll] = useState(false);
  if (context === null) return null;
  const { game, config, cleaning } = context;
  const kpis = cleaningKpis(game, config);
  const provision = yearEndProvision(game, config);
  const tenders = openTenders(game).length;
  const Panel = panel === null ? null : PANELS[panel].Panel;

  return (
    <Section title="Nettoyage" aside="Moyenne de 3 mois">
      <dl className="mb-3 grid grid-cols-2 border-t border-l border-line">
        <Kpi label="Marge horaire réelle" value={orDash(kpis.hourlyMargin, formatExactMoney)} isAlert={(kpis.hourlyMargin ?? 0) < 0} />
        <Kpi label="Qualité moyenne" value={orDash(kpis.averageQuality, (value) => `${value} / 100`)} isAlert={(kpis.averageQuality ?? 100) < 52} />
        <Kpi label="Temps productif" value={orDash(kpis.productiveShare, formatPercent)} detail={`Route ${orDash(kpis.travelShare, formatPercent)}`} />
        <Kpi label="Absentéisme" value={orDash(kpis.absenceRate, formatPercent)} isAlert={(kpis.absenceRate ?? 0) > 0.12} />
        <Kpi label="Chiffre récurrent" value={orDash(kpis.recurringShare, formatPercent)} detail={`Ponctuel ${orDash(kpis.recurringShare, (share) => formatPercent(1 - share))}`} />
        <Kpi
          label="Primes de fin d'année"
          value={provision === null ? "—" : formatMoney(provision.sectorBonus + provision.ownBonus)}
          detail={provision !== null && provision.ownBonus > 0 ? `À provisionner ${formatMoney(provision.monthlyAdvice)}/mois` : "Acquises à ce jour"}
        />
      </dl>
      {kpis.sinks > 0 && (
        <p className="mb-3 text-sm font-semibold text-danger">
          {kpis.sinks > 1 ? `${kpis.sinks} chantiers perdent` : "Un chantier perd"} de l'argent. Voir l'audit.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {(Object.keys(PANELS) as PanelId[]).map((id) => (
          <Button key={id} variant="secondary" className={id === "tenders" ? "col-span-2 px-2!" : "px-2!"} onClick={() => setPanel(id)}>
            {PANELS[id].label}
            {id === "tenders" && tenders > 0 && ` (${tenders})`}
          </Button>
        ))}
      </div>
      {cleaning.months.length > 0 && (
        <button type="button" onClick={() => setShowsAll(true)} className="mt-1 min-h-11 text-[15px] font-semibold text-accent underline">
          Voir mois par mois
        </button>
      )}
      {Panel !== null && <Panel onClose={() => setPanel(null)} />}
      {showsAll && <MonthsSheet onClose={() => setShowsAll(false)} />}
    </Section>
  );
}

interface KpiProps {
  readonly label: string;
  readonly value: string;
  readonly detail?: string;
  readonly isAlert?: boolean;
}

const Kpi = ({ label, value, detail, isAlert = false }: KpiProps) => (
  <div className="border-r border-b border-line px-2.5 py-2">
    <dt className="text-[13px] leading-snug text-muted">{label}</dt>
    <dd className={`text-[17px] leading-snug font-bold ${isAlert ? "text-danger" : ""}`}>
      {value}
      {detail !== undefined && <span className="block text-[13px] font-normal text-muted">{detail}</span>}
    </dd>
  </div>
);

function MonthsSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  if (context === null) return null;
  return (
    <Sheet title="Nettoyage, mois par mois" subtitle="Marge avant frais généraux et rémunération du dirigeant" onClose={onClose}>
      {[...context.cleaning.months].reverse().map(({ month, workedHours, travelHours, leakHours, averageQuality, margin, sinks }) => (
        <Row
          key={month}
          label={<span className="font-semibold">{month.slice(5)}/{month.slice(0, 4)}</span>}
          detail={`${Math.round(workedHours)} h prestées, ${Math.round(travelHours)} h de route, ${Math.round(leakHours)} h perdues. Qualité ${averageQuality}${sinks > 0 ? `, ${sinks} à perte` : ""}`}
          value={formatMoney(margin)}
          tone={margin < 0 ? "danger" : "normal"}
        />
      ))}
    </Sheet>
  );
}
