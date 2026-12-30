import { useState } from "react";
import { usualMonthlyCost } from "../../engine/belgianPayroll";
import { skillLabel } from "../../engine/people";
import { currentStaff, isAtWork, previewDismissal, wageCategoryOf } from "../../engine/staffing";
import { traitsOf } from "../../engine/team";
import { useGameStore } from "../../store/gameStore";
import type { Employee } from "../../types/game";
import { WorkerFile } from "../cleaning/WorkerFile";
import { Button } from "../components/controls";
import { Empty, Row, Section, Sheet, Tag } from "../components/layout";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney, formatNumber, formatPercent } from "../format";
import { Avatar } from "../scene/Avatar";
import { CareSection, TeamOuting } from "../team/Care";
import { Recruitment, SearchSheet } from "../team/Recruitment";
import { useGame } from "../useGame";

export function TeamScreen() {
  const { game, config } = useGame();
  const [isHiring, setIsHiring] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const staff = currentStaff(game);
  const selected = staff.find(({ id }) => id === selectedId);
  const { jointCommittee } = config.sector;
  const costOf = (employee: Employee): number =>
    usualMonthlyCost(employee, game.currentDate, jointCommittee, config.law).employerCost;

  return (
    <>
      <Section title="Équipe" aside={jointCommittee.label}>
        {staff.length === 0 && <Empty>Vous travaillez seul. Embauchez quand les heures vendues dépassent les vôtres.</Empty>}
        {staff.map((employee) => (
          <button
            key={employee.id}
            type="button"
            onClick={() => setSelectedId(employee.id)}
            className="flex w-full items-center gap-3 border-t border-line text-left first:border-t-0 active:bg-paper [&>div]:flex-1"
          >
            <Avatar name={employee.name} mood={employee.morale >= 65 ? "happy" : employee.morale < 35 ? "cross" : "calm"} />
            <Row
              label={
                <>
                  <span className="font-semibold">{employee.name}</span> <StatusTag employee={employee} />
                </>
              }
              detail={
                <>
                  {wageCategoryOf(employee, config)?.label}, {formatPercent(employee.workShare)}
                  <span className="block">
                    {traitsOf(employee).map(({ label }) => label).join(", ")}
                  </span>
                  <span className="block">
                    Métier {employee.skill}, moral {Math.round(employee.morale)}
                  </span>
                </>
              }
              value={formatMoney(costOf(employee))}
              valueDetail="par mois"
            />
          </button>
        ))}
        {staff.length > 0 && (
          <Row
            isTotal
            label="Coût mensuel de l'équipe"
            value={formatMoney(staff.reduce((total, employee) => total + costOf(employee), 0))}
          />
        )}
        <TeamOuting />
      </Section>
      <Recruitment onSearch={() => setIsHiring(true)} />
      {isHiring && <SearchSheet onClose={() => setIsHiring(false)} />}
      {selected !== undefined && <EmployeeSheet employee={selected} onClose={() => setSelectedId(null)} />}
    </>
  );
}

function StatusTag({ employee }: { readonly employee: Employee }) {
  const { game } = useGame();
  if (employee.dimonaFiledOn === null) return <Tag tone="danger">Non déclaré</Tag>;
  if (employee.startsOn > game.currentDate) return <Tag tone="neutral">Arrive le {formatDate(employee.startsOn)}</Tag>;
  if (employee.weatherDays.includes(game.currentDate)) return <Tag tone="warn">Chômage intempéries</Tag>;
  if (!isAtWork(employee, game.currentDate) && employee.absence !== null) {
    if (employee.absence.kind === "training") return <Tag tone="accent">En formation jusqu'au {formatDate(employee.absence.until)}</Tag>;
    return <Tag tone="warn">Malade jusqu'au {formatDate(employee.absence.until)}</Tag>;
  }
  if (employee.endsOn !== null) return <Tag tone="neutral">Préavis jusqu'au {formatDate(employee.endsOn)}</Tag>;
  return null;
}

function EmployeeSheet({ employee, onClose }: { readonly employee: Employee; readonly onClose: () => void }) {
  const { game, config } = useGame();
  const { fileDimona, dismiss } = useGameStore.getState();
  const [isDismissing, setIsDismissing] = useState(false);
  const { jointCommittee } = config.sector;
  const cost = usualMonthlyCost(employee, game.currentDate, jointCommittee, config.law);
  const dismissal = previewDismissal(game, employee.id, config);
  const end = (mode: "notice" | "indemnity") => (): void => {
    dismiss(employee.id, mode);
    onClose();
  };

  if (isDismissing && dismissal !== null) {
    const { indemnity, noticeEndsOn } = dismissal;
    const weeks = `${formatNumber(indemnity.weeks)} semaine${indemnity.weeks > 1 ? "s" : ""}`;
    return (
      <Sheet
        title={`Licencier ${employee.name}`}
        onClose={onClose}
        footer={
          <div className="grid gap-2">
            <Button variant="secondary" onClick={end("notice")}>
              Faire prester le préavis
            </Button>
            <Button variant="danger" onClick={end("indemnity")}>
              Rompre aujourd'hui et payer l'indemnité
            </Button>
          </div>
        }
      >
        <Row label="Préavis légal estimé" detail={`Fin de contrat le ${formatDateWithYear(noticeEndsOn)}`} value={weeks} />
        <Row label="Indemnité brute" value={formatMoney(indemnity.gross)} />
        <Row label="Cotisations patronales" value={formatMoney(indemnity.employerSocialSecurity)} />
        <Row isTotal label="Coût d'une rupture immédiate" value={formatMoney(indemnity.employerCost)} />
      </Sheet>
    );
  }

  return (
    <Sheet
      title={employee.name}
      subtitle={wageCategoryOf(employee, config)?.label ?? ""}
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          {employee.dimonaFiledOn === null && (
            <Button onClick={() => fileDimona(employee.id)}>Déposer la Dimona maintenant</Button>
          )}
          {dismissal !== null && (
            <Button variant="danger" onClick={() => setIsDismissing(true)}>
              Licencier
            </Button>
          )}
        </div>
      }
    >
      <p className="mb-1">
        <StatusTag employee={employee} />
      </p>
      <Row label="Moral" value={`${Math.round(employee.morale)} / 100`} tone={employee.morale < 35 ? "danger" : "normal"} />
      <Row label="Métier" detail={`Niveau : ${skillLabel(employee.skill)}`} value={`${employee.skill} / 100`} />
      {traitsOf(employee).map(({ id, label, description }) => (
        <Row key={id} label={label} detail={description} />
      ))}
      <CareSection employee={employee} />
      <WorkerFile employee={employee} />
      {employee.monthlyPerk > 0 && <Row label="Avantage accordé" value={`${formatMoney(employee.monthlyPerk)}/mois HTVA`} />}
      {employee.wageAdvance > 0 && <Row label="Acompte déjà versé" detail="Retenu sur la prochaine paie" value={formatMoney(employee.wageAdvance)} />}
      <Row label="Entrée en service" value={formatDateWithYear(employee.startsOn)} />
      <Row
        label="Temps de travail"
        value={`${formatNumber(jointCommittee.weeklyHours * employee.workShare)} h par semaine`}
      />
      <Row
        label="Dimona"
        value={employee.dimonaFiledOn === null ? "Non déposée" : `Déposée le ${formatDate(employee.dimonaFiledOn)}`}
        tone={employee.dimonaFiledOn === null ? "danger" : "normal"}
      />
      <Row label="Salaire horaire brut" value={formatExactMoney(employee.grossRate)} />
      <Row label="Salaire brut" value={`${formatMoney(cost.gross)}/mois`} />
      <Row label="Cotisations et vacances" value={`${formatMoney(cost.employerCost - cost.gross)}/mois`} />
      <Row isTotal label="Coût réel" value={`${formatMoney(cost.employerCost)}/mois`} />
    </Sheet>
  );
}
