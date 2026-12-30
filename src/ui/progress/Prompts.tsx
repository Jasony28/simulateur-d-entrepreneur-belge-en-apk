import { talents } from "../../data/progress";
import { chooseTalent, levelView } from "../../engine/progress";
import { reviewedYears } from "../../engine/yearReview";
import { useGameStore } from "../../store/gameStore";
import type { MonthVerdict } from "../../types/progress";
import { Button } from "../components/controls";
import { Row, Sheet, Tag } from "../components/layout";
import { formatMoney, formatMonth } from "../format";
import { useGame } from "../useGame";
import { useTween } from "../useTween";
import { ChallengeResultSheet } from "./Challenges";
import { LeagueRows } from "./CompanySheet";
import { YearSheet } from "./YearSheet";

/** Bulletin du mois puis choix du talent, une fois le temps arrêté et les événements lus. */
export function Prompts() {
  const prompt = useGameStore((state) => (state.passage === null && state.openEventIds.length === 0 ? state.prompts[0] : undefined));
  if (prompt === "challenge") return <ChallengeResultSheet />;
  if (prompt === "bulletin") return <BulletinSheet />;
  if (prompt === "year") return <LastYearPrompt />;
  return prompt === "talent" ? <TalentSheet /> : null;
}

function LastYearPrompt() {
  const { game } = useGame();
  const closePrompt = useGameStore((state) => state.closePrompt);
  const [year] = reviewedYears(game);
  return year === undefined ? null : <YearSheet year={year} onClose={closePrompt} />;
}

const VERDICTS: Readonly<Record<MonthVerdict, { readonly label: string; readonly className: string }>> = {
  great: { label: "Excellent mois", className: "bg-accent text-white" },
  good: { label: "Bon mois", className: "bg-accent-soft text-accent" },
  flat: { label: "Mois à l'équilibre", className: "bg-warn-soft text-warn" },
  bad: { label: "Mauvais mois", className: "bg-danger-soft text-danger" },
};

function BulletinSheet() {
  const { game } = useGame();
  const closePrompt = useGameStore((state) => state.closePrompt);
  const { bulletin } = game.progress;
  if (bulletin === null) return null;
  const { month, revenue, previousRevenue, result, verdict, comment, isRecord, rank, previousRank } = bulletin;
  const climb = previousRank === null ? 0 : previousRank - rank;
  const change = previousRevenue === null ? null : revenue - previousRevenue;
  return (
    <Sheet
      title={`Bulletin de ${formatMonth(month)}`}
      onClose={closePrompt}
      footer={
        <Button className="w-full" onClick={closePrompt}>
          Continuer
        </Button>
      }
    >
      <div className={`rounded-md px-4 py-3 ${VERDICTS[verdict].className}`}>
        <p className="text-xl font-bold">{VERDICTS[verdict].label}</p>
        <p className="mt-0.5 text-[15px] leading-snug">{comment}</p>
      </div>
      <div className="mt-3">
        <Row
          label="Facturé"
          detail={change === null ? undefined : `${change >= 0 ? "+" : "−"}${formatMoney(Math.abs(change))} sur le mois d'avant`}
          value={<Counted amount={revenue} />}
          valueDetail={isRecord ? <Tag tone="accent">Record</Tag> : undefined}
        />
        <Row label="Résultat" detail="Avant impôt" value={<Counted amount={result} />} tone={result < 0 ? "danger" : "accent"} />
        <Row
          label="Place dans la zone"
          value={`${rank}e`}
          valueDetail={climb > 0 ? `${climb} place${climb > 1 ? "s" : ""} gagnée${climb > 1 ? "s" : ""}` : climb < 0 ? `${-climb} place${climb < -1 ? "s" : ""} perdue${climb < -1 ? "s" : ""}` : undefined}
          tone={climb > 0 ? "accent" : climb < 0 ? "danger" : "normal"}
        />
      </div>
      <div className="mt-2 border-t border-line pt-2">
        <LeagueRows around />
      </div>
    </Sheet>
  );
}

/** Le montant défile depuis zéro à l'ouverture. */
function Counted({ amount }: { readonly amount: number }) {
  return <>{formatMoney(useTween(amount, 900, 0))}</>;
}

function TalentSheet() {
  const { game } = useGame();
  const act = useGameStore((state) => state.act);
  const closePrompt = useGameStore((state) => state.closePrompt);
  const { offeredTalentIds, pendingTalents } = game.progress;
  const { number, title } = levelView(game);
  if (offeredTalentIds.length === 0) {
    return (
      <Sheet title={`Niveau ${number}`} subtitle={title} onClose={closePrompt}>
        <p className="text-[15px]">Vous avez déjà tous les talents. Il ne reste plus qu'à travailler.</p>
      </Sheet>
    );
  }
  return (
    <Sheet title={`Niveau ${number} : ${title}`} subtitle="Choisissez un talent, il dure toute la partie" onClose={closePrompt}>
      <div className="grid gap-2.5">
        {offeredTalentIds.map((id, index) => {
          const talent = talents.find((item) => item.id === id);
          if (talent === undefined) return null;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                act((state) => chooseTalent(state, id));
                if (pendingTalents <= 1) closePrompt();
              }}
              style={{ animationDelay: `${index * 90}ms` }}
              className="rise-in min-h-16 rounded-md border border-[#9fb0aa] px-4 py-3 text-left active:bg-accent-soft"
            >
              <span className="block text-[17px] leading-tight font-bold text-accent">{talent.title}</span>
              <span className="mt-1 block text-[15px] leading-snug">{talent.description}</span>
            </button>
          );
        })}
      </div>
      {pendingTalents > 1 && <p className="mt-3 text-sm text-muted">Encore {pendingTalents - 1} à choisir ensuite.</p>}
    </Sheet>
  );
}
