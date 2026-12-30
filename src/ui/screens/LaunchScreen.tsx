import { useState } from "react";
import { belgianLaw } from "../../data/laws";
import { challenges } from "../../data/challenges";
import { sectorChoices, sectors } from "../../data/sectors";
import { toCents } from "../../engine/money";
import { incorporationCost } from "../../engine/newGame";
import { monthOf } from "../../engine/calendar";
import { companyStage } from "../../engine/progress";
import { currentStaff } from "../../engine/staffing";
import { useGameStore } from "../../store/gameStore";
import type { LegalForm, Region, SectorId } from "../../types/game";
import { AmountInput, Button, Segmented } from "../components/controls";
import { formatDateWithYear, formatMoney } from "../format";
import { ImportSheet } from "../components/SaveCode";
import { ChallengesSheet } from "../progress/Challenges";
import { UpdateOffer } from "../components/UpdatePanel";
import { Sheet } from "../components/layout";
import { BusinessScene } from "../scene/BusinessScene";

export function LaunchScreen() {
  const game = useGameStore((state) => state.game);
  const loadProblem = useGameStore((state) => state.loadProblem);
  const resume = useGameStore((state) => state.resume);
  const stars = useGameStore((state) => challenges.reduce((sum, { id }) => sum + (state.settings.challengeStars[id] ?? 0), 0));
  const [sheet, setSheet] = useState<"challenges" | "import" | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  return (
    <div className="pt-safe pb-safe px-safe flex h-full flex-col overflow-y-auto bg-slate-bar text-white">
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-5 pt-14 pb-6">
        <h1 className="text-[34px] leading-[1.1] font-bold text-balance">Simulateur d'entrepreneur belge</h1>
        <p className="mt-3 max-w-sm text-base leading-relaxed text-on-slate">
          Signez, facturez, payez la TVA et l'ONSS. L'argent en banque n'est pas toujours le vôtre.
        </p>

        <div className="my-6 overflow-hidden rounded-lg">
          <BusinessScene
            companyName={game?.company.name ?? "Votre nom ici"}
            region={game?.company.region ?? "wallonia"}
            sectorId={game?.company.sectorId ?? "cleaning"}
            month={game === null ? 5 : monthOf(game.currentDate)}
            weather={game?.weather ?? "clear"}
            stage={game === null ? 1 : companyStage(game)}
            staffNames={game === null ? ["Luc M.", "Nadia B."] : currentStaff(game).map(({ name }) => name)}
            vehicles={game === null ? 1 : game.assets.filter(({ kind }) => kind === "vehicle").length}
          />
        </div>

        <div className="mt-auto grid gap-3">
          <UpdateOffer />
          {loadProblem !== null && (
            <p className="rounded-md bg-danger-soft p-3 text-[15px] text-danger">
              La sauvegarde n'a pas pu être lue. Elle a été mise de côté. Vous pouvez commencer une nouvelle partie.
            </p>
          )}
          {game !== null && (
            <button
              type="button"
              onClick={resume}
              className="rounded-md bg-accent px-4 py-3.5 text-left active:bg-[#185539]"
            >
              <span className="block text-[17px] font-bold">Reprendre {game.company.name}</span>
              <span className="text-sm">
                {formatDateWithYear(game.currentDate)}, {formatMoney(game.finances.bankBalance)} en banque
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsCreating(true)}
            className={`min-h-14 rounded-md px-4 text-left text-[17px] font-bold ${
              game === null ? "bg-accent active:bg-[#185539]" : "border border-[#6a7b84] active:bg-[#33424b]"
            }`}
          >
            Nouvelle partie
          </button>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setSheet("challenges")} className="flex min-h-14 items-center justify-between gap-2 rounded-md border border-[#6a7b84] px-4 text-left font-bold active:bg-[#33424b]">
              Défis
              <span className="text-sm font-semibold text-on-slate">
                {stars}/{challenges.length * 3} étoiles
              </span>
            </button>
            <button type="button" onClick={() => setSheet("import")} className="min-h-14 rounded-md border border-[#6a7b84] px-4 text-left text-[15px] leading-tight font-bold active:bg-[#33424b]">
              Reprendre avec un code
            </button>
          </div>
          <p className="text-sm text-on-slate">Version {__APP_VERSION__}</p>
        </div>
      </div>
      {sheet === "challenges" && <ChallengesSheet onClose={() => setSheet(null)} />}
      {sheet === "import" && <ImportSheet onClose={() => setSheet(null)} />}
      {isCreating && <NewGameSheet replacesSave={game !== null} onClose={() => setIsCreating(false)} />}
    </div>
  );
}

const REGIONS: readonly { readonly value: Region; readonly label: string }[] = [
  { value: "wallonia", label: "Wallonie" },
  { value: "brussels", label: "Bruxelles" },
  { value: "flanders", label: "Flandre" },
];

const LEGAL_FORMS: readonly { readonly value: LegalForm; readonly label: string }[] = [
  { value: "sole_proprietor", label: "Personne physique" },
  { value: "srl", label: "SRL" },
];

/** Enseigne proposée si le joueur n'en écrit pas. */
const DEFAULT_NAMES: Readonly<Record<SectorId, string>> = {
  cleaning: "Net & Clair",
  landscaping: "Tonte & Co",
  transport: "Colis Presto",
  construction: "Brique par Brique",
  tech: "Bug & Fils",
};

function NewGameSheet({ replacesSave, onClose }: { readonly replacesSave: boolean; readonly onClose: () => void }) {
  const newGame = useGameStore((state) => state.newGame);
  const [companyName, setCompanyName] = useState("");
  const [region, setRegion] = useState<Region>("wallonia");
  const [legalForm, setLegalForm] = useState<LegalForm>("sole_proprietor");
  const [sectorId, setSectorId] = useState<SectorId>("cleaning");
  const capital = sectors[sectorId].startingCapital;
  const [equity, setEquity] = useState(capital.recommended);

  const name = companyName.trim() || DEFAULT_NAMES[sectorId];
  const problem =
    equity < capital.minimum ? `Il faut au moins ${formatMoney(toCents(capital.minimum))} pour ce secteur.` : null;

  return (
    <Sheet
      title="Nouvelle partie"
      onClose={onClose}
      footer={
        <>
          {(problem ?? replacesSave) && (
            <p className="mb-2 text-sm text-muted">{problem ?? "La partie enregistrée sera remplacée."}</p>
          )}
          <Button
            className="w-full"
            disabled={problem !== null}
            onClick={() => newGame({ companyName: name, legalForm, region, sectorId, startingEquity: toCents(equity) })}
          >
            Créer l'entreprise
          </Button>
        </>
      }
    >
      <div className="-mx-4 -mt-4 mb-4">
        <BusinessScene companyName={name} region={region} sectorId={sectorId} month={1} weather="clear" stage={0} staffNames={[]} vehicles={0} />
      </div>
      <div className="grid gap-5">
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Nom de l'entreprise</span>
          <input
            type="text"
            value={companyName}
            maxLength={32}
            autoComplete="off"
            placeholder={DEFAULT_NAMES[sectorId]}
            onChange={(event) => setCompanyName(event.target.value)}
            className="min-h-12 w-full rounded-md border border-[#9fb0aa] px-3 text-base outline-none focus:border-accent"
          />
        </label>

        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">Secteur</legend>
          <div className="overflow-hidden rounded-md border border-[#9fb0aa]">
            {sectorChoices.map(({ id, label, jointCommittee, startingCapital }) => {
              const isSelected = id === sectorId;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSectorId(id);
                    setEquity(startingCapital.recommended);
                  }}
                  className={`block min-h-13 w-full border-t border-line px-3 py-2 text-left first:border-t-0 ${
                    isSelected ? "bg-accent text-white" : "text-ink"
                  }`}
                >
                  <span className="block text-[15px] font-semibold">{label}</span>
                  <span className="block text-sm">{jointCommittee.label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <Segmented label="Région" options={REGIONS} value={region} onChange={setRegion} />

        <div>
          <Segmented label="Forme juridique" options={LEGAL_FORMS} value={legalForm} onChange={setLegalForm} />
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {legalForm === "srl"
              ? `Patrimoine séparé et impôt des sociétés. Pas de capital minimum légal, mais un plan financier sur ${belgianLaw.incorporation.financialPlanHorizonMonths.value} mois est obligatoire : s'il est manifestement insuffisant et que la société fait faillite dans les trois ans, les fondateurs peuvent en répondre.`
              : "Simple et peu coûteux. Le bénéfice est taxé à l'impôt des personnes physiques et vous répondez des dettes sur vos biens personnels."}
          </p>
          <p className="mt-1 text-sm font-semibold">
            Frais de constitution : {formatMoney(incorporationCost(legalForm, belgianLaw))}
          </p>
        </div>

        <AmountInput
          label="Capital de départ"
          value={equity}
          step={1000}
          onChange={setEquity}
          hint={`Conseillé : ${formatMoney(toCents(capital.recommended))}`}
        />
      </div>
    </Sheet>
  );
}
