import { useState } from "react";
import { missingAssets } from "../../engine/assets";
import { workload } from "../../engine/contracts";
import { missingPermits } from "../../engine/mechanics";
import { declineProject, projectTemplateOf, projectTerms, projectView, reputationForProjects, setProjectPace, signProject, type ProjectView } from "../../engine/projects";
import { useGameStore } from "../../store/gameStore";
import type { ProjectPace, ProjectPlan } from "../../types/projects";
import { Button, Segmented } from "../components/controls";
import { Empty, Meter, Row, Section, Sheet, Tag } from "../components/layout";
import { MissingGear } from "../components/MissingGear";
import { formatDate, formatDateWithYear, formatMoney, formatNumber, formatPercent } from "../format";
import { useGame } from "../useGame";
import { SiteDrawing } from "./SiteDrawing";

const PLAN_CHOICES: readonly { readonly value: ProjectPlan; readonly label: string }[] = [
  { value: "tight", label: "Serré" },
  { value: "normal", label: "Normal" },
  { value: "relaxed", label: "Souple" },
];
const PACE_CHOICES: readonly { readonly value: ProjectPace; readonly label: string }[] = [
  { value: "calm", label: "Au calme" },
  { value: "steady", label: "Régulier" },
  { value: "rush", label: "À fond" },
];
const PACE_DETAILS: Readonly<Record<ProjectPace, string>> = {
  calm: "Les petites missions passent avant. Le chantier prend ce qui reste.",
  steady: "Le chantier avance juste assez vite pour tenir la date.",
  rush: "Tout le monde sur le chantier. Les petites missions attendent.",
};

const days = (count: number): string => `${formatNumber(count)} jour${count > 1 ? "s" : ""}`;

function DelayTag({ delayDays, contract }: ProjectView) {
  if (contract.status === "planned") return <Tag tone="neutral">Débute le {formatDate(contract.startsOn)}</Tag>;
  if (delayDays > 7) return <Tag tone="danger">{days(delayDays)} de retard</Tag>;
  return <Tag tone="accent">{delayDays < -7 ? `${days(-delayDays)} d'avance` : "Dans les temps"}</Tag>;
}

function OfferSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const [plan, setPlan] = useState<ProjectPlan>("normal");
  const terms = projectTerms(game, plan, config);
  if (terms === null) return null;
  const { template, service, netPrice, deposit, estimatedCost, endsOn, startsOn, weeklyHours } = terms;
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(game, config);
  const free = Math.max(0, weeklyCapacityHours - weeklyCommittedHours);
  const isMissing = missingAssets(game, service, config).length + missingPermits(game, service, config).length > 0;
  const answer = (action: () => void) => (): void => {
    action();
    onClose();
  };
  return (
    <Sheet
      title={template.title}
      subtitle={template.customerName}
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          <Button disabled={isMissing} onClick={answer(() => act((state, engine) => signProject(state, plan, engine)))}>
            {isMissing ? "Équipez-vous d'abord" : `Signer pour ${formatMoney(netPrice)}`}
          </Button>
          <Button variant="secondary" onClick={answer(() => act(declineProject))}>
            Refuser
          </Button>
        </div>
      }
    >
      <p className="mb-4 text-base leading-relaxed">{template.pitch}</p>
      <Segmented label="Délai négocié" options={PLAN_CHOICES} value={plan} onChange={setPlan} />
      <div className="mt-2">
        <Row label="À livrer avant le" detail={`Début le ${formatDateWithYear(startsOn)}`} value={formatDateWithYear(endsOn)} />
        <Row label="Prix HTVA" detail={`Coût estimé ${formatMoney(estimatedCost)}`} value={formatMoney(netPrice)} valueDetail={`marge ${formatPercent(1 - estimatedCost / netPrice)}`} />
        <Row label="Acompte à la signature" value={formatMoney(deposit)} />
        <Row
          label="Travail"
          detail={`${formatNumber(template.hours)} h au total. Il vous reste ${formatNumber(free)} h libres par semaine.`}
          value={`${formatNumber(weeklyHours)} h`}
          valueDetail="par semaine"
          tone={weeklyHours > free ? "warn" : "normal"}
        />
      </div>
      {weeklyHours > free && <p className="text-sm text-warn">Avec l'équipe actuelle, la date ne tiendra pas : prévoyez d'engager ou de refuser des missions.</p>}
      {isMissing && (
        <div className="mt-4">
          <MissingGear service={service} />
        </div>
      )}
      <h3 className="mt-4 mb-1 text-[15px] font-bold">Une facture à chaque étape</h3>
      {template.phases.map(({ label, share, isOutdoor }) => (
        <Row key={label} label={label} {...(isOutdoor && { detail: "Dehors, sensible à la météo" })} value={formatMoney(netPrice * share)} />
      ))}
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Retard : 1 % de pénalité par semaine, 5 % au plus. Livré deux semaines plus tôt : prime de 2 %. L'acompte est déduit de la dernière facture.
      </p>
    </Sheet>
  );
}

function SiteSheet({ view, onClose }: { readonly view: ProjectView; readonly onClose: () => void }) {
  const { game } = useGame();
  const act = useGameStore((state) => state.act);
  const { template, contract, share, daysLeft, phases, run } = view;
  return (
    <Sheet title={template.title} subtitle={template.customerName} onClose={onClose}>
      <SiteDrawing sectorId={game.company.sectorId} share={share} />
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="text-2xl font-bold">{formatPercent(share)}</span>
        <DelayTag {...view} />
      </div>
      <div className="my-2">
        <Meter value={share} isAlert={view.delayDays > 7} />
      </div>
      <Row
        label="Date promise"
        detail={daysLeft >= 0 ? `Encore ${days(daysLeft)}` : `Dépassée de ${days(-daysLeft)}`}
        value={formatDateWithYear(contract.endsOn ?? contract.startsOn)}
        tone={daysLeft < 0 ? "danger" : "normal"}
      />
      <Row
        label="Heures prestées"
        {...((contract.reworkHours ?? 0) > 0 && { detail: `Plus ${formatNumber(contract.reworkHours ?? 0)} h de reprises avant la réception` })}
        value={`${formatNumber(contract.completedHours)} h`}
        valueDetail={`sur ${formatNumber(contract.requiredHours)} h`}
      />
      <div className="mt-3">
        <Segmented label="Rythme du chantier" options={PACE_CHOICES} value={run.pace} onChange={(pace) => act((state) => setProjectPace(state, pace))} />
        <p className="mt-1.5 text-sm text-muted">{PACE_DETAILS[run.pace]}</p>
      </div>
      <h3 className="mt-4 mb-1 text-[15px] font-bold">Étapes</h3>
      {phases.map(({ label, status, progress, plannedOn, net, isOutdoor }) => (
        <Row
          key={label}
          label={<span className={status === "current" ? "font-bold" : ""}>{label}</span>}
          detail={
            status === "done" ? "Terminée et facturée" : `${status === "current" ? `${formatPercent(progress)}, p` : "P"}révue le ${formatDate(plannedOn)}${isOutdoor ? ", dehors" : ""}`
          }
          value={formatMoney(net)}
          tone={status === "done" ? "accent" : status === "current" ? "normal" : "muted"}
        />
      ))}
      <p className="mt-2 text-sm text-muted">Prix signé, acompte compris : {formatMoney(contract.netPrice)} HTVA. Acompte de {formatMoney(contract.depositInvoiced)} déduit de la dernière facture.</p>
    </Sheet>
  );
}

/** `isCompact` : sur l'accueil, rien ne s'affiche sans offre ni chantier. */
export function ProjectSection({ isCompact = false }: { readonly isCompact?: boolean }) {
  const { game } = useGame();
  const [isOpen, setIsOpen] = useState(false);
  const view = projectView(game);
  const { offer, delivered } = game.projects;
  const offered = projectTemplateOf(offer?.templateId);
  if (isCompact && view === null && offered === undefined) return null;
  const close = (): void => setIsOpen(false);
  const count = delivered.length;
  return (
    <Section title="Grand chantier" {...(!isCompact && count > 0 && { aside: `${count} livré${count > 1 ? "s" : ""}` })}>
      {view !== null ? (
        <button type="button" onClick={() => setIsOpen(true)} className="block w-full text-left active:bg-paper">
          {!isCompact && <SiteDrawing sectorId={game.company.sectorId} share={view.share} />}
          <span className="mt-1 flex items-start justify-between gap-3">
            <span className="min-w-0 text-base font-bold">{view.template.title}</span>
            <span className="shrink-0">
              <DelayTag {...view} />
            </span>
          </span>
          <span className="mt-0.5 mb-2 block text-sm text-muted">
            {view.phases[view.run.phase]?.label}, étape {view.run.phase + 1} sur {view.phases.length}. {formatPercent(view.share)} du chantier.
          </span>
          <Meter value={view.share} isAlert={view.delayDays > 7} />
          <span className="flex min-h-11 items-center text-[15px] font-semibold text-accent">Suivre le chantier</span>
        </button>
      ) : offered !== undefined && offer !== null ? (
        <button type="button" onClick={() => setIsOpen(true)} className="block w-full text-left active:bg-paper">
          <span className="block text-base font-bold">{offered.title}</span>
          <span className="block text-[15px] leading-snug text-muted">
            {offered.customerName}, environ {offered.months} mois de travail. Offre valable jusqu'au {formatDateWithYear(offer.validUntil)}.
          </span>
          <span className="flex min-h-11 items-center text-[15px] font-semibold text-accent">Étudier l'offre</span>
        </button>
      ) : (
        <Empty>
          {game.company.reputation < reputationForProjects(game)
            ? `Il faut une réputation de ${reputationForProjects(game)} pour qu'on vous confie un chantier de plusieurs mois. Vous êtes à ${game.company.reputation}.`
            : "Aucune offre pour le moment. Les chantiers de plusieurs mois se présentent quelques fois par an."}
        </Empty>
      )}
      {isOpen && (view !== null ? <SiteSheet view={view} onClose={close} /> : <OfferSheet onClose={close} />)}
    </Section>
  );
}
