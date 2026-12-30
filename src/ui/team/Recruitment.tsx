import { useState } from "react";
import { recruitment } from "../../data/recruitment";
import { traits as traitList } from "../../data/life";
import { usualMonthlyCost } from "../../engine/belgianPayroll";
import { toCents } from "../../engine/money";
import {
  candidateAsEmployee,
  canInterview,
  canStartSearch,
  channelOf,
  dismissCandidates,
  hireCandidate,
  interviewCandidate,
  interviewEnergy,
  lowerOffer,
  negotiateWage,
  skillLabel,
  startSearch,
  vehicleShortage,
} from "../../engine/people";
import { hireEmployee, previewHire, wageCategoryOf } from "../../engine/staffing";
import { useGameStore } from "../../store/gameStore";
import type { Employee } from "../../types/game";
import type { Candidate, Eagerness } from "../../types/people";
import { Button, Segmented } from "../components/controls";
import { Row, Section, Sheet, Tag } from "../components/layout";
import { formatDate, formatExactMoney, formatMoney, formatPercent } from "../format";
import { Avatar } from "../scene/Avatar";
import { useGame } from "../useGame";

const EAGERNESS: Readonly<Record<Eagerness, { readonly label: string; readonly detail: string }>> = {
  high: { label: "Forte", detail: "Acceptera sans doute un peu moins" },
  medium: { label: "Réelle", detail: "Négocier est un pari" },
  low: { label: "Faible", detail: "A d'autres offres. N'insistez pas." },
};

const years = (count: number): string => (count === 0 ? "Sans expérience" : `${count} an${count > 1 ? "s" : ""} d'expérience`);

/** Annonce en cours, candidats à voir ou bouton pour chercher. */
export function Recruitment({ onSearch }: { readonly onSearch: () => void }) {
  const { game } = useGame();
  const act = useGameStore((state) => state.act);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { search, candidates } = game.people;
  const selected = candidates.find(({ id }) => id === selectedId);
  const until = candidates[0]?.availableUntil;
  return (
    <Section title="Recrutement" aside={until === undefined ? undefined : `Jusqu'au ${formatDate(until)}`}>
      {search !== null && <Row label="Annonce en ligne" detail="Réponses attendues" value={formatDate(search.answersOn)} />}
      {candidates.map((candidate) => (
        <button
          key={candidate.id}
          type="button"
          onClick={() => setSelectedId(candidate.id)}
          className="flex w-full items-center gap-3 border-t border-line text-left first:border-t-0 active:bg-paper [&>div]:flex-1"
        >
          <Avatar name={candidate.name} />
          <Row
            label={<span className="font-semibold">{candidate.name}</span>}
            detail={candidate.isInterviewed ? `Métier ${candidate.skill}, ${skillLabel(candidate.skill)}` : years(candidate.experienceYears)}
            value={<RateOf candidate={candidate} />}
            valueDetail={candidate.isInterviewed ? "vu en entretien" : "à rencontrer"}
          />
        </button>
      ))}
      {search === null && (
        <Button className="my-2 w-full" variant={candidates.length > 0 ? "secondary" : "primary"} onClick={onSearch}>
          {candidates.length > 0 ? "Chercher d'autres profils" : "Recruter"}
        </Button>
      )}
      {candidates.length > 0 && (
        <Button className="w-full" variant="secondary" onClick={() => act((state) => dismissCandidates(state))}>
          Remercier tout le monde
        </Button>
      )}
      {selectedId !== null && selected === undefined && (
        <Sheet title="La porte se referme" onClose={() => setSelectedId(null)}>
          <p className="text-base leading-relaxed">Votre proposition n'a pas plu. La personne a remercié, repris son CV et payé son propre parking.</p>
        </Sheet>
      )}
      {selected !== undefined && <CandidateSheet candidate={selected} onClose={() => setSelectedId(null)} />}
    </Section>
  );
}

/** Sur l'accueil : des candidats attendent une réponse. */
export function CandidatesNotice() {
  const { game } = useGame();
  const setTab = useGameStore((state) => state.setTab);
  const { candidates } = game.people;
  const [first] = candidates;
  if (first === undefined) return null;
  return (
    <Section title="Recrutement">
      <div className="flex items-center gap-3">
        <span className="flex -space-x-2">
          {candidates.map(({ id, name }) => (
            <Avatar key={id} name={name} size={36} />
          ))}
        </span>
        <p className="min-w-0 flex-1 text-[15px] leading-snug">
          {candidates.length > 1 ? `${candidates.length} personnes attendent` : "Une personne attend"} votre réponse
          <span className="block text-sm text-muted">Jusqu'au {formatDate(first.availableUntil)}</span>
        </p>
      </div>
      <button type="button" onClick={() => setTab("team")} className="min-h-11 text-[15px] font-semibold text-accent">
        Voir les candidats
      </button>
    </Section>
  );
}

function RateOf({ candidate }: { readonly candidate: Candidate }) {
  const { config } = useGame();
  return <>{config.sector.jointCommittee.workerStatus === "blue_collar" ? `${formatExactMoney(candidate.askedRate)}/h` : `${formatMoney(candidate.askedRate)}/mois`}</>;
}

function CandidateSheet({ candidate, onClose }: { readonly candidate: Candidate; readonly onClose: () => void }) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const [isDimonaStep, setIsDimonaStep] = useState(false);
  const { id, name, isInterviewed, eagerness, isNegotiated } = candidate;
  const employee = candidateAsEmployee(game, id, true, config);
  if (employee === null) return null;
  if (isDimonaStep) {
    const hire = (fileDimona: boolean): void => {
      act((state, engine) => hireCandidate(state, id, fileDimona, engine));
      onClose();
    };
    return <DimonaSheet employee={employee} onHire={hire} onClose={onClose} />;
  }
  const offer = lowerOffer(game, candidate, config);
  const cost = usualMonthlyCost(employee, employee.startsOn, config.sector.jointCommittee, config.law);
  return (
    <Sheet
      title={name}
      subtitle={`${wageCategoryOf(employee, config)?.label ?? ""}, ${formatPercent(candidate.workShare)}`}
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          {!isInterviewed && (
            <Button disabled={!canInterview(game)} onClick={() => act((state) => interviewCandidate(state, id))}>
              Faire passer un entretien (énergie −{interviewEnergy})
            </Button>
          )}
          {isInterviewed && offer !== null && (
            <Button variant="secondary" onClick={() => act((state, engine) => negotiateWage(state, id, engine))}>
              Proposer {formatPercent(1 - offer / candidate.askedRate)} de moins
            </Button>
          )}
          <Button variant={isInterviewed ? "primary" : "secondary"} onClick={() => setIsDimonaStep(true)}>
            {isInterviewed ? "Engager" : "Engager sans entretien"}
          </Button>
        </div>
      }
    >
      <div className="mb-3 flex items-start gap-3">
        <Avatar name={name} size={56} mood={isInterviewed && eagerness === "high" ? "happy" : "calm"} />
        <p className="min-w-0 flex-1 text-base leading-relaxed">{candidate.pitch}</p>
      </div>
      <Row label="Selon le CV" value={years(candidate.experienceYears)} />
      {isInterviewed ? (
        <>
          <Row label="Métier" detail={`Niveau : ${skillLabel(candidate.skill)}. 50 est l'ordinaire.`} value={`${candidate.skill} / 100`} tone={candidate.skill >= 58 ? "accent" : "normal"} />
          {traitList
            .filter((trait) => candidate.traits.includes(trait.id))
            .map(({ id: traitId, label, description }) => (
              <Row key={traitId} label={label} detail={description} />
            ))}
          <Row label="Motivation" detail={EAGERNESS[eagerness].detail} value={EAGERNESS[eagerness].label} />
        </>
      ) : (
        <Row label="Métier, caractère, motivation" value={<Tag tone="neutral">À découvrir en entretien</Tag>} />
      )}
      <Row
        label="Salaire demandé"
        detail={isNegotiated ? "Négocié, c'est le dernier mot" : isInterviewed && offer === null ? "Au barème, impossible de descendre" : undefined}
        value={<RateOf candidate={candidate} />}
      />
      <Row isTotal label="Coût réel pour vous" detail="Cotisations et vacances comprises" value={`${formatMoney(cost.employerCost)}/mois`} />
      <VehicleWarning />
    </Sheet>
  );
}

/** Dans le transport, un chauffeur sans véhicule coûte et ne rapporte rien. */
function VehicleWarning() {
  const { game, config } = useGame();
  const shortage = vehicleShortage(game, config);
  if (shortage === null) return null;
  const { vehicles, drivers } = shortage;
  return (
    <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm leading-snug text-warn">
      Vous aurez {drivers} chauffeurs, vous compris, pour {vehicles} véhicule{vehicles > 1 ? "s" : ""}. Sans véhicule libre, un chauffeur est payé à attendre.
    </p>
  );
}

interface DimonaSheetProps {
  readonly employee: Employee;
  readonly onHire: (fileDimona: boolean) => void;
  readonly onClose: () => void;
}

function DimonaSheet({ employee, onHire, onClose }: DimonaSheetProps) {
  const { game, config } = useGame();
  const { wageCategoryCode, workShare, startsOn } = employee;
  const preview = previewHire(game, { wageCategoryCode, workShare, fileDimona: true }, config);
  return (
    <Sheet
      title="Déclaration Dimona"
      subtitle={`Entrée en service le ${formatDate(startsOn)}`}
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          <Button onClick={() => onHire(true)}>Déposer la Dimona et embaucher</Button>
          <Button variant="danger" onClick={() => onHire(false)}>
            Embaucher sans déclarer
          </Button>
        </div>
      }
    >
      <p className="text-base leading-relaxed">
        La Dimona annonce l'embauche à l'ONSS. Elle est gratuite et obligatoire au plus tard au moment où le travail commence.
      </p>
      {preview !== null && (
        <>
          <h3 className="mt-4 text-[15px] font-bold">Si vous l'oubliez</h3>
          <Row label="En cas de contrôle, au minimum" value={formatMoney(preview.undeclaredRisk.minimumCost)} tone="danger" />
          <Row label="Au maximum" value={formatMoney(preview.undeclaredRisk.maximumCost)} tone="danger" />
        </>
      )}
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Vous pourrez encore déclarer cette personne depuis sa fiche, mais après son entrée en service la déclaration est tardive.
      </p>
    </Sheet>
  );
}

const WORK_SHARES = ["0.5", "0.6", "0.8", "1"] as const;
type Way = "public" | "agency" | "now";

/** Fonction, temps de travail et façon de chercher. */
export function SearchSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const { jointCommittee } = config.sector;
  const [wageCategoryCode, setCategory] = useState(jointCommittee.wageCategories[0]?.code ?? "");
  const [share, setShare] = useState<(typeof WORK_SHARES)[number]>("1");
  const [way, setWay] = useState<Way>("public");
  const [isDimonaStep, setIsDimonaStep] = useState(false);
  const options = { wageCategoryCode, workShare: Number(share) };
  const preview = previewHire(game, { ...options, fileDimona: true }, config);
  if (preview === null) return null;
  if (isDimonaStep) {
    const hire = (fileDimona: boolean): void => {
      act((state, engine) => hireEmployee(state, { ...options, fileDimona }, engine));
      onClose();
    };
    return <DimonaSheet employee={preview.employee} onHire={hire} onClose={onClose} />;
  }
  const start = (): void => {
    if (way === "now") return setIsDimonaStep(true);
    act((state, engine) => startSearch(state, { ...options, channel: way }, engine));
    onClose();
  };
  const publicChannel = channelOf("public");
  const agency = channelOf("agency");
  const ways: readonly { readonly id: Way; readonly label: string; readonly detail: string }[] = [
    { id: "public", label: recruitment.publicOffices[game.company.region], detail: `Gratuit, ${publicChannel.candidates} candidats dans ${publicChannel.days} jours` },
    { id: "agency", label: "Bureau de sélection", detail: `${formatMoney(toCents(agency.cost))} HTVA, ${agency.candidates} bons profils dans ${agency.days} jours` },
    { id: "now", label: "La première personne venue", detail: "Commence au plus vite, métier ordinaire, caractère surprise" },
  ];
  return (
    <Sheet
      title="Recruter"
      subtitle={jointCommittee.label}
      onClose={onClose}
      footer={
        <Button className="w-full" disabled={way !== "now" && !canStartSearch(game, way, config)} onClick={start}>
          {way === "now" ? "Continuer vers la Dimona" : "Publier l'annonce"}
        </Button>
      }
    >
      <Choices
        legend="Fonction"
        value={wageCategoryCode}
        onChange={setCategory}
        options={jointCommittee.wageCategories.map(({ code, label, productivity, teamBonus }) => ({
          id: code,
          label,
          detail:
            teamBonus > 0 ? `Rendement de l'équipe +${formatPercent(teamBonus)}` : productivity > 1 ? `Rendement +${formatPercent(productivity - 1)}` : "Rendement de base",
        }))}
      />
      <Segmented
        label={`Temps de travail (plein temps : ${jointCommittee.weeklyHours} h)`}
        options={WORK_SHARES.map((value) => ({ value, label: formatPercent(Number(value)) }))}
        value={share}
        onChange={setShare}
      />
      <div className="mt-5">
        <Choices legend="Où chercher" value={way} onChange={setWay} options={ways} />
      </div>
      <Row
        isTotal
        label="Coût réel au barème"
        detail={preview.cost.firstHireReduction > 0 ? `Réduction premiers engagements de ${formatMoney(preview.cost.firstHireReduction)} comprise` : "Un bon profil demandera un peu plus"}
        value={`${formatMoney(preview.cost.employerCost)}/mois`}
      />
      <VehicleWarning />
    </Sheet>
  );
}

interface ChoicesProps<T extends string> {
  readonly legend: string;
  readonly value: T;
  readonly options: readonly { readonly id: T; readonly label: string; readonly detail: string }[];
  readonly onChange: (id: T) => void;
}

function Choices<T extends string>({ legend, value, options, onChange }: ChoicesProps<T>) {
  return (
    <fieldset className="mb-5">
      <legend className="mb-1.5 text-sm font-semibold">{legend}</legend>
      <div className="overflow-hidden rounded-md border border-[#9fb0aa]">
        {options.map(({ id, label, detail }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === value}
            onClick={() => onChange(id)}
            className={`block min-h-13 w-full border-t border-line px-3 py-2 text-left first:border-t-0 ${id === value ? "bg-accent text-white" : ""}`}
          >
            <span className="block text-[15px] font-semibold">{label}</span>
            <span className="block text-sm">{detail}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
