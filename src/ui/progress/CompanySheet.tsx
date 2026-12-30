import { useState } from "react";
import { progressConfig, talents } from "../../data/progress";
import { leagueTable } from "../../engine/progress";
import { reviewedYears } from "../../engine/yearReview";
import { useGameStore } from "../../store/gameStore";
import { Button } from "../components/controls";
import { Empty, Row, Sheet } from "../components/layout";
import { formatMoney, formatNumber } from "../format";
import { useGame } from "../useGame";
import { YearSheet } from "./YearSheet";

const { points, levels } = progressConfig;

export function CompanySheet({ onClose }: { readonly onClose: () => void }) {
  const { game } = useGame();
  const openTalents = useGameStore((state) => state.openTalents);
  const { talentIds, pendingTalents, level } = game.progress;
  const [year, setYear] = useState<number | null>(null);
  const years = reviewedYears(game);
  const owned = talents.filter(({ id }) => talentIds.includes(id));
  if (year !== null) return <YearSheet year={year} onClose={() => setYear(null)} />;
  return (
    <Sheet title={levels[level]?.title ?? ""} subtitle={`Niveau ${level + 1} sur ${levels.length}`} onClose={onClose}>
      <h3 className="text-[15px] font-bold">La zone d'activité</h3>
      <p className="mb-1 text-sm text-muted">Chiffre d'affaires mensuel, moyenne de trois mois</p>
      <LeagueRows />
      {years.length > 0 && (
        <>
          <h3 className="mt-5 mb-2 text-[15px] font-bold">Vos bilans annuels</h3>
          <div className="grid grid-cols-3 gap-2">
            {years.map((item) => (
              <Button key={item} variant="secondary" onClick={() => setYear(item)}>
                {item}
              </Button>
            ))}
          </div>
        </>
      )}
      <h3 className="mt-5 text-[15px] font-bold">Vos talents</h3>
      {owned.length === 0 && <Empty>Un talent à choisir à chaque nouveau niveau.</Empty>}
      {owned.map(({ id, title, description }) => (
        <Row key={id} label={<span className="font-semibold">{title}</span>} detail={description} />
      ))}
      {pendingTalents > 0 && (
        <Button
          className="mt-2 w-full"
          onClick={() => {
            onClose();
            openTalents();
          }}
        >
          Choisir un talent{pendingTalents > 1 ? ` (${pendingTalents} en attente)` : ""}
        </Button>
      )}
      <h3 className="mt-5 text-[15px] font-bold">Gagner de l'expérience</h3>
      <Row label="Badge" value={`+${points.badge}`} />
      <Row label="Objectif atteint" value={`+${points.goal}`} />
      <Row label="Contrat signé" value={`+${points.signed}`} />
      <Row label="Mission livrée" value={`+${points.mission}`} />
      <Row label={`Tranche de ${formatNumber(points.revenuePerPoint * progressConfig.league.scale[game.company.sectorId])} € facturés`} value="+1" />
    </Sheet>
  );
}

/** Tout le classement, ou seulement les voisins immédiats. */
export function LeagueRows({ around = false }: { readonly around?: boolean }) {
  const { game } = useGame();
  const table = leagueTable(game);
  const own = table.findIndex(({ isOwn }) => isOwn);
  const first = Math.max(0, Math.min(own - 1, table.length - 3));
  return (
    <ol>
      {(around ? table.slice(first, first + 3) : table).map(({ name, rank, revenue, isOwn, isRival }) => (
        <li key={`${name}-${rank}`} className={`flex items-baseline gap-3 border-t border-line px-2 py-2 text-[15px] first:border-t-0 ${isOwn ? "bg-accent-soft font-bold" : ""}`}>
          <span className="w-6 shrink-0 text-right text-muted">{rank}</span>
          <span className="min-w-0 flex-1">
            {name}
            {isRival && <span className="text-sm font-normal text-danger"> votre rival</span>}
          </span>
          <span className="shrink-0">{formatMoney(revenue)}</span>
        </li>
      ))}
    </ol>
  );
}
