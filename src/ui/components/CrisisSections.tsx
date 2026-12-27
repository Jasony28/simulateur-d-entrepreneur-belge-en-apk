import { useState } from "react";
import { paymentPlanMonths, paymentPlanObstacle, planInstalments, type PlanObstacle } from "../../engine/debts";
import {
  bankruptcyOutcome,
  canExtendProtection,
  canOpenReorganisation,
  creditorApproval,
  earliestPlanVote,
  frozenDebt,
  isEquityInsufficient,
  isPlanLegal,
} from "../../engine/insolvency";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { BankruptcyOutcome, Liability } from "../../types/game";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney, formatPercent } from "../format";
import { useGame } from "../useGame";
import { Button, Segmented } from "./controls";
import { Row, Section, Sheet } from "./layout";

const OBSTACLES: Readonly<Record<PlanObstacle, string>> = {
  not_negotiable: "Cette dette doit être payée en une fois",
  already_planned: "Déjà étalée",
  plan_broken: "Un plan précédent n'a pas été respecté",
  reputation: "Ce fournisseur ne vous fait plus confiance",
};

/** Dettes en retard : elles sont payées dès que l'argent arrive, ou étalées sur demande. */
export function OverdueDebts() {
  const { game } = useGame();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const overdue = game.liabilities.filter(({ status }) => status === "overdue");
  const selected = overdue.find(({ id }) => id === selectedId);
  if (overdue.length === 0) return null;
  return (
    <Section title="Dettes en retard" aside={`Depuis ${game.finances.daysInPaymentDefault} jours`}>
      {overdue.map((liability) => {
        const obstacle = paymentPlanObstacle(game, liability);
        return (
          <Row
            key={liability.id}
            label={liability.label}
            detail={
              obstacle === null ? (
                <button
                  type="button"
                  onClick={() => setSelectedId(liability.id)}
                  className="min-h-11 font-semibold text-accent underline"
                >
                  Négocier un plan d'apurement
                </button>
              ) : (
                OBSTACLES[obstacle]
              )
            }
            value={formatExactMoney(liability.amount)}
            valueDetail={
              liability.lateCharges > 0
                ? `dont ${formatExactMoney(liability.lateCharges)} de frais`
                : `Échéance ${formatDate(liability.dueOn)}`
            }
            tone="danger"
          />
        );
      })}
      {selected !== undefined && <PlanSheet liability={selected} onClose={() => setSelectedId(null)} />}
    </Section>
  );
}

function PlanSheet({ liability, onClose }: { readonly liability: Liability; readonly onClose: () => void }) {
  const { config } = useGame();
  const negotiatePaymentPlan = useGameStore((state) => state.negotiatePaymentPlan);
  const choices = paymentPlanMonths(liability, config.law);
  const [months, setMonths] = useState(choices[0] ?? 1);
  const instalments = planInstalments(liability, months, config.law);
  const total = instalments.reduce((sum, amount) => sum + amount, 0);
  return (
    <Sheet
      title="Plan d'apurement"
      subtitle={liability.label}
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          onClick={() => {
            negotiatePaymentPlan(liability.id, months);
            onClose();
          }}
        >
          Payer {formatMoney(instalments[0] ?? 0)} par mois
        </Button>
      }
    >
      <Segmented
        label="Durée"
        options={choices.map((value) => ({ value: String(value), label: `${value} mois` }))}
        value={String(months)}
        onChange={(value) => setMonths(Number(value))}
      />
      <div className="mt-3">
        <Row label="Dette actuelle, frais compris" value={formatExactMoney(liability.amount)} />
        <Row label="Intérêts du plan, environ" value={formatExactMoney(total - liability.amount)} />
        <Row isTotal label="Total à payer" value={formatExactMoney(total)} />
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Une seule tranche manquée annule le plan : tout le solde redevient dû, et ce créancier n'en accordera plus
        d'autre.
      </p>
    </Sheet>
  );
}

const SHARES = [0.2, 0.4, 0.6, 0.8, 1];
const YEARS = [1, 2, 3, 5];

/** Procédure de réorganisation judiciaire : ouverture, sursis, plan et vote. */
export function ReorganisationSection() {
  const { game, config } = useGame();
  const { extendProtection, openReorganisation } = useGameStore.getState();
  const [isPlanning, setIsPlanning] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const { status, judicialReorganisation } = game.company;
  if (status === "judicial_reorganisation" && judicialReorganisation !== null) {
    const { protectionEndsOn, voteOn, proposedRepaymentShare } = judicialReorganisation;
    const canStillVote = earliestPlanVote(game) <= protectionEndsOn;
    return (
      <Section title="Réorganisation judiciaire">
        <Row
          label="Dettes gelées"
          detail="Aucun créancier ne peut les réclamer"
          value={formatMoney(frozenDebt(game))}
        />
        <Row
          label="Fin du sursis"
          detail="Sans plan homologué, c'est la faillite"
          value={formatDateWithYear(protectionEndsOn)}
        />
        {voteOn !== null && (
          <Row
            label="Vote des créanciers"
            detail={`Vous proposez de rembourser ${formatPercent(proposedRepaymentShare ?? 0)}`}
            value={formatDate(voteOn)}
          />
        )}
        <div className="mt-2 grid gap-2">
          {voteOn === null && (
            <Button disabled={!canStillVote} onClick={() => setIsPlanning(true)}>
              {canStillVote ? "Proposer un plan aux créanciers" : "Trop tard pour organiser un vote"}
            </Button>
          )}
          {canExtendProtection(game, config.law) && (
            <Button variant="secondary" onClick={extendProtection}>
              Demander une prolongation du sursis
            </Button>
          )}
        </div>
        {isPlanning && <ReorganisationPlanSheet onClose={() => setIsPlanning(false)} />}
      </Section>
    );
  }
  if (!canOpenReorganisation(game)) return null;
  const outcome = bankruptcyOutcome(game, config);
  return (
    <Section title="Entreprise en difficulté">
      <Row
        label="Ce que vous devriez personnellement"
        detail="Si la faillite était prononcée aujourd'hui"
        value={formatMoney(outcome.personalLiability)}
        tone={outcome.personalLiability > 0 ? "danger" : "normal"}
      />
      <Button variant="secondary" className="mt-2 mb-1 w-full" onClick={() => setIsConfirming(true)}>
        Demander une réorganisation judiciaire
      </Button>
      {isConfirming && (
        <Sheet
          title="Réorganisation judiciaire (PRJ)"
          onClose={() => setIsConfirming(false)}
          footer={
            <Button
              className="w-full"
              onClick={() => {
                openReorganisation();
                setIsConfirming(false);
              }}
            >
              Déposer la requête
            </Button>
          }
        >
          <Row
            label="Avocat et frais, HTVA"
            value={formatMoney(toCents(config.law.insolvency.reorganisationCost.value))}
          />
          <Row
            label="Durée du premier sursis"
            value={`${config.law.insolvency.reorganisationInitialMonths.value} mois`}
          />
          <p className="mt-2 text-[15px] leading-relaxed">
            Vos dettes actuelles sont gelées, sauf les salaires. Vous devez payer les nouvelles à temps et faire voter
            un plan de remboursement avant la fin du sursis. Votre réputation en souffre, et le jeu ne permet qu'une PRJ
            par entreprise.
          </p>
        </Sheet>
      )}
    </Section>
  );
}

function ReorganisationPlanSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const proposePlan = useGameStore((state) => state.proposePlan);
  const [repaymentShare, setRepaymentShare] = useState(0.6);
  const [years, setYears] = useState(3);
  const plan = { repaymentShare, years };
  const debt = frozenDebt(game);
  return (
    <Sheet
      title="Plan de réorganisation"
      subtitle="Les créanciers votent dans deux semaines"
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          disabled={!isPlanLegal(plan, config.law)}
          onClick={() => {
            proposePlan(plan);
            onClose();
          }}
        >
          Déposer ce plan
        </Button>
      }
    >
      <div className="grid gap-4">
        <Segmented
          label="Part remboursée"
          options={SHARES.map((share) => ({ value: String(share), label: formatPercent(share) }))}
          value={String(repaymentShare)}
          onChange={(value) => setRepaymentShare(Number(value))}
        />
        <Segmented
          label="Durée"
          options={YEARS.map((value) => ({ value: String(value), label: `${value} an${value > 1 ? "s" : ""}` }))}
          value={String(years)}
          onChange={(value) => setYears(Number(value))}
        />
      </div>
      <div className="mt-3">
        <Row label="Dettes gelées" value={formatMoney(debt)} />
        <Row label="À rembourser" value={formatMoney(debt * repaymentShare)} />
        <Row label="Par trimestre" value={formatMoney((debt * repaymentShare) / (years * 4))} />
        <Row
          label="Chance qu'un créancier vote oui"
          detail="Il faut la majorité des créanciers et la moitié des montants"
          value={formatPercent(creditorApproval(game, plan))}
        />
      </div>
    </Sheet>
  );
}

const CAUSES: Readonly<Record<BankruptcyOutcome["cause"], string>> = {
  unlimited_liability:
    "En personne physique, il n'y a pas de séparation entre l'entreprise et vous : le solde se paie sur vos biens. Un tribunal peut ensuite effacer ce qui reste, si vous le demandez.",
  insufficient_equity:
    "La SRL a moins de trois ans et son capital de départ était manifestement insuffisant pour le plan financier. Le tribunal met une part des dettes à charge du fondateur.",
  personal_guarantee: "La SRL vous protège, sauf pour le crédit que vous avez cautionné.",
  none: "Aucune dette ne vous est réclamée personnellement.",
};

/** Bilan affiché quand la partie est perdue. */
export function BankruptcyReport() {
  const { game, config } = useGame();
  const { bankruptcy, startingEquity, legalForm, foundedOn } = game.company;
  if (bankruptcy === null) return null;
  return (
    <Section title="Faillite" aside={formatDateWithYear(bankruptcy.declaredOn)}>
      <Row label="Dettes" value={formatMoney(bankruptcy.debts)} />
      <Row
        label="Récupéré par le curateur"
        detail="Banque, factures et vente du matériel"
        value={formatMoney(bankruptcy.realisedAssets)}
      />
      <Row label="Dettes non couvertes" value={formatMoney(bankruptcy.shortfall)} />
      {legalForm === "srl" && (
        <Row
          label="Capital de départ"
          detail={`Société créée le ${formatDateWithYear(foundedOn)}`}
          value={formatMoney(startingEquity)}
          valueDetail={isEquityInsufficient(startingEquity, config.sector) ? "Insuffisant" : "Suffisant"}
        />
      )}
      <Row
        isTotal
        label="À payer de votre poche"
        value={formatMoney(bankruptcy.personalLiability)}
        tone={bankruptcy.personalLiability > 0 ? "danger" : "accent"}
      />
      <p className="mt-1 text-[15px] leading-relaxed">{CAUSES[bankruptcy.cause]}</p>
    </Section>
  );
}
