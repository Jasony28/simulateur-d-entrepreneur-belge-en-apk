import { useState } from "react";
import { zoneDistance, ongoingSites, presentStaff, type RunningSite } from "../../engine/cleaning/core";
import { assignedStaff, assignSite, lateNoticeFor, planRoutes, travelPlan, workerWeek, type WorkerWeek } from "../../engine/cleaning/planning";
import { rotationPlan } from "../../engine/cleaning/quality";
import { customerName, serviceOf } from "../../engine/contracts";
import { useGameStore } from "../../store/gameStore";
import type { SlotId } from "../../types/cleaning";
import { Button, Segmented } from "../components/controls";
import { Empty, Row, Sheet, Tag } from "../components/layout";
import { formatNumber, formatPercent, formatRate } from "../format";
import type { PanelProps } from "./CleaningHub";
import { ChoiceButton, ChoiceList, describeRound, Heading, labelOf, Note, useCleaning } from "./parts";

type View = "slots" | "team" | "zones";
const VIEWS: readonly { readonly value: View; readonly label: string }[] = [
  { value: "slots", label: "Par créneau" },
  { value: "team", label: "Par personne" },
  { value: "zones", label: "Zones" },
];

export function PlanningSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [view, setView] = useState<View>("slots");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (context === null) return null;
  const { game, deep } = context;
  const sites = ongoingSites(game, deep);
  const selected = sites.find(({ contract }) => contract.id === selectedId);
  const free = sites.filter(({ contract, site }) => site.visitsPerWeek > 0 && assignedStaff(game, contract).length === 0).length;
  const hasStaff = presentStaff(game).length > 0;

  return (
    <Sheet
      title="Planning et zones"
      subtitle="Une équipe fixe par quartier roule moins et travaille mieux"
      onClose={onClose}
      footer={
        <Button className="w-full" disabled={free === 0 || !hasStaff} onClick={() => act(planRoutes)}>
          {!hasStaff ? "Engagez d'abord quelqu'un" : free === 0 ? "Tous les chantiers sont affectés" : `Répartir ${free} chantier${free > 1 ? "s" : ""} par zone`}
        </Button>
      }
    >
      <Segmented label="Vue de la semaine" options={VIEWS} value={view} onChange={setView} />
      <div className="mt-4">
        {view === "slots" && <Slots sites={sites} onSelect={setSelectedId} />}
        {view === "team" && <Team />}
        {view === "zones" && <Zones />}
      </div>
      {selected !== undefined && <AssignSheet running={selected} onClose={() => setSelectedId(null)} />}
    </Sheet>
  );
}

function Slots({ sites, onSelect }: { readonly sites: readonly RunningSite[]; readonly onSelect: (id: string) => void }) {
  const context = useCleaning();
  if (context === null) return null;
  const { game, config, deep } = context;
  if (sites.length === 0) return <Empty>Aucun chantier à planifier.</Empty>;
  const plan = travelPlan(game, deep);
  const rotation = rotationPlan(game, config);
  return (
    <>
      {deep.slots.map((slot) => {
        const own = sites.filter(({ site }) => site.slot === slot.id);
        if (own.length === 0) return null;
        return (
          <section key={slot.id} className="mb-5">
            <h3 className="text-[15px] font-bold">
              {slot.label} <span className="text-sm font-normal text-muted">{slot.hours}</span>
            </h3>
            {slot.id === "weekend" && (
              <p className={`text-sm ${rotation.neededHours > rotation.availableHours ? "font-semibold text-danger" : "text-muted"}`}>
                Samedi : {formatRate(rotation.neededHours)} h à prester, {formatNumber(rotation.availableHours)} h possibles entre 10 h et 16 h.
              </p>
            )}
            {own.map(({ contract, site }) => {
              const team = assignedStaff(game, contract);
              const travel = plan.get(contract.id);
              return (
                <button key={contract.id} type="button" onClick={() => onSelect(contract.id)} className="block w-full border-t border-line text-left first:border-t-0 active:bg-paper">
                  <Row
                    label={<span className="font-semibold">{customerName(game, contract.customerId)}</span>}
                    detail={`${labelOf(deep.zones, site.zone)}. ${team.length === 0 ? "Sans équipe fixe" : team.map(({ name }) => name).join(", ")}`}
                    value={`${formatRate(contract.requiredHours)} h${site.visitsPerWeek > 0 ? "/mois" : ""}`}
                    valueDetail={travel === undefined ? undefined : `Route ${formatRate(travel.hours)} h`}
                    tone={team.length === 0 ? "muted" : "normal"}
                  />
                </button>
              );
            })}
          </section>
        );
      })}
      <Note>Touchez un chantier pour choisir qui y va. Une équipe fixe connaît les lieux : jusqu'à {formatPercent(deep.settings.planning.familiarityGain)} de temps gagné et une meilleure qualité.</Note>
    </>
  );
}

function WeekAlerts({ week }: { readonly week: WorkerWeek }) {
  const context = useCleaning();
  if (context === null) return null;
  const { config, deep } = context;
  const minimum = config.law.cleaning.minimumShiftHours.value;
  return (
    <span className="mt-1 flex flex-wrap gap-1.5">
      {week.isOverloaded && <Tag tone="danger">Trop d'heures</Tag>}
      {week.isSplit && <Tag tone="warn">Horaire coupé</Tag>}
      {week.shortSlots.map((slot: SlotId) => (
        <Tag key={slot} tone="warn">
          {labelOf(deep.slots, slot)} : moins de {minimum} h
        </Tag>
      ))}
      {week.zoneCount > 2 && <Tag tone="neutral">{week.zoneCount} zones</Tag>}
    </span>
  );
}

function Team() {
  const context = useCleaning();
  if (context === null) return null;
  const { game, config, deep } = context;
  const team = presentStaff(game);
  if (team.length === 0) return <Empty>Vous travaillez seul : le planning est dans votre tête.</Empty>;
  return (
    <>
      {team.map((employee) => {
        const week = workerWeek(game, employee, config);
        return (
          <Row
            key={employee.id}
            label={<span className="font-semibold">{employee.name}</span>}
            detail={
              <>
                {week.sites.length === 0 ? "Aucun chantier fixe, à disposition" : week.slots.map((slot) => labelOf(deep.slots, slot)).join(", ")}
                {week.idleWeeklyHours > 0.1 && <span className="block">{formatRate(week.idleWeeklyHours)} h payées sans travail par semaine</span>}
                <WeekAlerts week={week} />
              </>
            }
            value={`${formatRate(week.weeklyHours)} h`}
            valueDetail={`sur ${formatRate(week.availableHours)} h`}
            tone={week.isOverloaded ? "danger" : "normal"}
          />
        );
      })}
      <Note>
        Une prestation dure au moins {config.law.cleaning.minimumShiftHours.value} heures. En dessous, vous payez la différence. Un horaire coupé, tôt le matin
        puis le soir, use le moral.
      </Note>
    </>
  );
}

function Zones() {
  const context = useCleaning();
  if (context === null) return null;
  const { game, cleaning, deep } = context;
  const sites = ongoingSites(game, deep);
  const plan = travelPlan(game, deep);
  const base = cleaning.facility.zone;
  return (
    <>
      <Note>Départ : {labelOf(deep.zones, base)}. Aller simple, puis chantiers en cours.</Note>
      {deep.zones.map(({ id, label }) => {
        const { minutes, kilometres } = zoneDistance(deep, base, id);
        const own = sites.filter(({ site }) => site.zone === id);
        const hours = own.reduce((total, { contract }) => total + (plan.get(contract.id)?.hours ?? 0), 0);
        const km = own.reduce((total, { contract }) => total + (plan.get(contract.id)?.kilometres ?? 0), 0);
        return (
          <Row
            key={id}
            label={<span className="font-semibold">{label}</span>}
            detail={`${minutes} min, ${formatNumber(kilometres)} km`}
            value={own.length === 0 ? "Aucun" : `${own.length} chantier${own.length > 1 ? "s" : ""}`}
            valueDetail={own.length === 0 ? undefined : `${formatRate(hours)} h, ${formatNumber(km)} km`}
            tone={own.length === 0 ? "muted" : "normal"}
          />
        );
      })}
      <Heading>Temps entre zones, en minutes</Heading>
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr>
            <th className="w-[38%]" aria-label="Départ" />
            {deep.zones.map(({ id, label }) => (
              <th key={id} scope="col" className="pb-1 text-right font-semibold" title={label}>
                {label.slice(0, 3)}.
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {deep.zones.map(({ id, label }, row) => (
            <tr key={id} className="border-t border-line">
              <th scope="row" className="py-1.5 pr-1 text-left font-normal">
                {label}
              </th>
              {deep.zones.map((other, column) => (
                <td key={other.id} className="py-1.5 text-right">
                  {deep.travelMinutes[row]?.[column]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function AssignSheet({ running: { contract, site }, onClose }: { readonly running: RunningSite; readonly onClose: () => void }) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [chosen, setChosen] = useState<readonly string[]>(contract.assignedEmployeeIds);
  if (context === null) return null;
  const { game, config, deep } = context;
  const team = presentStaff(game).filter(({ endsOn }) => endsOn === null);
  const ids = chosen.filter((id) => team.some((employee) => employee.id === id));
  const late = lateNoticeFor(game, contract.id, ids, config);
  const before = travelPlan(game, deep).get(contract.id);
  const planned = assignSite(game, contract.id, ids, config);
  const after = travelPlan(planned, deep).get(contract.id);
  return (
    <Sheet
      title={customerName(game, contract.customerId)}
      subtitle={`${serviceOf(contract.serviceTemplateId, config)?.label ?? ""}. ${describeRound(site, deep)}`}
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          onClick={() => {
            act((state, engine) => assignSite(state, contract.id, ids, engine));
            onClose();
          }}
        >
          {ids.length === 0 ? "Laisser sans équipe fixe" : "Enregistrer l'équipe"}
        </Button>
      }
    >
      {team.length === 0 && <Empty>Personne à affecter. Vous vous en chargez vous-même.</Empty>}
      {team.length > 0 && (
        <ChoiceList label="Qui y va ?">
          {team.map((employee) => {
            const week = workerWeek(planned, employee, config);
            const isOn = ids.includes(employee.id);
            return (
              <ChoiceButton
                key={employee.id}
                label={employee.name}
                detail={
                  <>
                    {formatRate(week.weeklyHours)} h sur {formatRate(week.availableHours)} h par semaine
                    {isOn && <WeekAlerts week={week} />}
                  </>
                }
                isOn={isOn}
                onClick={() => setChosen(isOn ? ids.filter((id) => id !== employee.id) : [...ids, employee.id])}
              />
            );
          })}
        </ChoiceList>
      )}
      {late.length > 0 && (
        <p className="mt-3 text-sm font-semibold text-warn">
          Changement d'horaire annoncé trop tard pour {late.map(({ name }) => name).join(", ")} : moral en baisse et risque lors d'un contrôle. Délai prévu :{" "}
          {config.law.partTime.scheduleNoticeBusinessDays.value} jours ouvrables.
        </p>
      )}
      <Heading>Trajets de ce chantier</Heading>
      <Row label="Aujourd'hui" value={`${formatRate(before?.hours ?? 0)} h`} valueDetail={`${formatNumber(before?.kilometres ?? 0)} km`} />
      <Row label="Avec ce choix" value={`${formatRate(after?.hours ?? 0)} h`} valueDetail={`${formatNumber(after?.kilometres ?? 0)} km`} tone="accent" />
    </Sheet>
  );
}
