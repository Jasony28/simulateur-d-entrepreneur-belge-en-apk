import { hasScheduleIssue } from "../../engine/cleaning";
import { monthlyLeakHours, setClocking } from "../../engine/cleaning/audit";
import { loadedHourlyCost } from "../../engine/cleaning/costs";
import { presentStaff } from "../../engine/cleaning/core";
import { checkClocking } from "../../engine/cleaning/workforce";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { ClockingMode } from "../../types/cleaning";
import { Button, Segmented } from "../components/controls";
import { Row, Sheet } from "../components/layout";
import { formatExactMoney, formatMoney, formatPercent, formatRate } from "../format";
import type { PanelProps } from "./CleaningHub";
import { Heading, Note, useCleaning } from "./parts";

export function ClockingSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  if (context === null) return null;
  const { game, config, cleaning, deep } = context;
  const { clocking } = deep.settings;
  const people = presentStaff(game).length;
  const leaks = monthlyLeakHours(game);
  const isPaper = cleaning.clocking === "paper";
  const subscription = toCents(clocking.softwareMonthlyBase + clocking.softwareMonthlyPerUser * people);
  return (
    <Sheet
      title="Pointage"
      subtitle="Les minutes perdues se paient au même tarif que les autres"
      onClose={onClose}
      footer={
        isPaper && (
          <Button className="w-full" disabled={cleaning.isClockingChecked || people === 0} onClick={() => act(checkClocking)}>
            {cleaning.isClockingChecked ? "Pointage vérifié ce mois-ci" : `Relancer et vérifier le pointage, −${clocking.checkEnergy} d'énergie`}
          </Button>
        )
      }
    >
      <Segmented<ClockingMode>
        label="Méthode"
        options={[
          { value: "paper", label: "Papier et SMS" },
          { value: "software", label: "Logiciel QR et GPS" },
        ]}
        value={cleaning.clocking}
        onChange={(mode) => act((state, engine) => setClocking(state, mode, engine))}
      />
      <Heading>Fuites du mois</Heading>
      <Row label="Écart moyen" detail="Par personne et par jour" value={`${formatRate(cleaning.leakMinutes)} min`} />
      <Row label="Heures payées sans travail" value={`${formatRate(leaks)} h`} tone={leaks > 10 ? "warn" : "normal"} />
      <Row label="Coût estimé" value={formatMoney(leaks * loadedHourlyCost(game, deep, config))} tone={leaks > 10 ? "warn" : "normal"} />

      <Heading>Comparaison</Heading>
      <Row
        label="Papier et SMS"
        detail={`${clocking.paperMinutesPerDay.min} à ${clocking.paperMinutesPerDay.max} minutes perdues par jour, disputes sur les heures`}
        value="Gratuit"
      />
      <Row
        label="Logiciel QR et GPS"
        detail={`Environ ${clocking.softwareMinutesPerDay} minutes par jour. Retrouve des extras à facturer et prouve les horaires.`}
        value={`${formatExactMoney(subscription)}`}
        valueDetail="HTVA par mois"
      />
      <Heading>En cas de contrôle social</Heading>
      <Row
        label={isPaper ? "Horaires difficiles à prouver" : "Horaires prouvés"}
        detail={hasScheduleIssue(game, config) ? "Changements tardifs, horaires coupés ou prestations trop courtes à justifier" : "Aucune irrégularité connue ce mois-ci"}
        value={hasScheduleIssue(game, config) ? formatPercent(clocking.paperFineProbability) : "En ordre"}
        {...(hasScheduleIssue(game, config) && { valueDetail: "risque d'amende" })}
        tone={hasScheduleIssue(game, config) ? "danger" : "accent"}
      />
      <Note>Le GPS se limite aux heures de travail et l'équipe en est informée. Sinon, le contrôle suivant viendra d'ailleurs.</Note>
    </Sheet>
  );
}
