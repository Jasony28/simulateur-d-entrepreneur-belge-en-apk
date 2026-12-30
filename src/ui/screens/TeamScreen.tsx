import { useState } from "react";
import { usualMonthlyCost } from "../../engine/belgianPayroll";
import { currentStaff, isAtWork, previewDismissal, previewHire, wageCategoryOf } from "../../engine/staffing";
import { traitsOf } from "../../engine/team";
import { useGameStore } from "../../store/gameStore";
import type { Employee } from "../../types/game";
import { WorkerFile } from "../cleaning/WorkerFile";
import { Button, Segmented } from "../components/controls";
import { Empty, Row, Section, Sheet, Tag } from "../components/layout";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney, formatNumber, formatPercent } from "../format";
import { Avatar } from "../scene/Avatar";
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
                    {traitsOf(employee).map(({ label }) => label).join(", ")}, moral {Math.round(employee.morale)}
                  </span>
                </>
              }
              value={formatMoney(costOf(employee))}
              valueDetail="coût par mois"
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
        <Button className="my-2 w-full" onClick={() => setIsHiring(true)}>
          Recruter
        </Button>
      </Section>
      {isHiring && <HireSheet onClose={() => setIsHiring(false)} />}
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
    return <Tag tone="warn">Malade jusqu'au {formatDate(employee.absence.until)}</Tag>;
  }
  if (employee.endsOn !== null) return <Tag tone="neutral">Préavis jusqu'au {formatDate(employee.endsOn)}</Tag>;
  return null;
}

const WORK_SHARES = ["0.5", "0.6", "0.8", "1"] as const;

function HireSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const hire = useGameStore((state) => state.hire);
  const { jointCommittee } = config.sector;
  const [wageCategoryCode, setCategory] = useState(jointCommittee.wageCategories[0]?.code ?? "");
  const [workShare, setWorkShare] = useState<(typeof WORK_SHARES)[number]>("0.5");
  const [isDimonaStep, setIsDimonaStep] = useState(false);
  const options = { wageCategoryCode, workShare: Number(workShare) };
  const preview = previewHire(game, { ...options, fileDimona: true }, config);
  if (preview === null) return null;

  const confirm = (fileDimona: boolean) => (): void => {
    hire({ ...options, fileDimona });
    onClose();
  };

  if (isDimonaStep) {
    return (
      <Sheet
        title="Déclaration Dimona"
        subtitle={`Entrée en service le ${formatDate(preview.startsOn)}`}
        onClose={onClose}
        footer={
          <div className="grid gap-2">
            <Button onClick={confirm(true)}>Déposer la Dimona et embaucher</Button>
            <Button variant="danger" onClick={confirm(false)}>
              Embaucher sans déclarer
            </Button>
          </div>
        }
      >
        <p className="text-base leading-relaxed">
          La Dimona annonce l'embauche à l'ONSS. Elle est gratuite et obligatoire au plus tard au moment où le travail
          commence.
        </p>
        <h3 className="mt-4 text-[15px] font-bold">Si vous l'oubliez</h3>
        <Row label="En cas de contrôle, au minimum" value={formatMoney(preview.undeclaredRisk.minimumCost)} tone="danger" />
        <Row label="Au maximum" value={formatMoney(preview.undeclaredRisk.maximumCost)} tone="danger" />
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Vous pourrez encore déclarer le travailleur depuis sa fiche, mais après son entrée en service la déclaration est
          tardive.
        </p>
      </Sheet>
    );
  }

  const { cost } = preview;
  return (
    <Sheet
      title="Recruter"
      subtitle={jointCommittee.label}
      onClose={onClose}
      footer={
        <Button className="w-full" onClick={() => setIsDimonaStep(true)}>
          Continuer vers la Dimona
        </Button>
      }
    >
      <fieldset className="mb-5">
        <legend className="mb-1.5 text-sm font-semibold">Fonction</legend>
        <div className="overflow-hidden rounded-md border border-[#9fb0aa]">
          {jointCommittee.wageCategories.map(({ code, label, productivity, teamBonus }) => (
            <button
              key={code}
              type="button"
              aria-pressed={code === wageCategoryCode}
              onClick={() => setCategory(code)}
              className={`block min-h-13 w-full border-t border-line px-3 py-2 text-left first:border-t-0 ${
                code === wageCategoryCode ? "bg-accent text-white" : ""
              }`}
            >
              <span className="block text-[15px] font-semibold">{label}</span>
              <span className="block text-sm">
                {teamBonus > 0
                  ? `Rendement de l'équipe +${formatPercent(teamBonus)}`
                  : productivity > 1
                    ? `Rendement +${formatPercent(productivity - 1)}`
                    : "Rendement de base"}
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <Segmented
        label={`Temps de travail (plein temps : ${jointCommittee.weeklyHours} h)`}
        options={WORK_SHARES.map((value) => ({ value, label: formatPercent(Number(value)) }))}
        value={workShare}
        onChange={setWorkShare}
      />
      <div className="mt-4">
        <Row label="Salaire horaire brut" value={formatExactMoney(preview.hourlyRate)} />
        <Row label="Salaire brut" value={`${formatMoney(cost.gross)}/mois`} />
        <Row
          label="Cotisations patronales"
          {...(cost.firstHireReduction > 0 && {
            detail: `Réduction premiers engagements : ${formatMoney(cost.firstHireReduction)}`,
          })}
          value={`${formatMoney(cost.employerSocialSecurity)}/mois`}
        />
        <Row
          label="Vacances annuelles"
          detail="Mis en réserve, payé l'année suivante"
          value={`${formatMoney(cost.annualHolidayContribution)}/mois`}
        />
        <Row isTotal label="Coût réel pour vous" value={`${formatMoney(cost.employerCost)}/mois`} />
      </div>
    </Sheet>
  );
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
      {traitsOf(employee).map(({ id, label, description }) => (
        <Row key={id} label={label} detail={description} />
      ))}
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
