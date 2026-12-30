import { useState } from "react";
import { monthOf } from "../../engine/calendar";
import { isOwnerOff } from "../../engine/life";
import { companyStage, levelView, ownRank } from "../../engine/progress";
import { currentStaff, isAtWork } from "../../engine/staffing";
import { Meter } from "../components/layout";
import { useGameStore } from "../../store/gameStore";
import { formatMoney, formatNumber } from "../format";
import { CompanySheet } from "../progress/CompanySheet";
import { useGame } from "../useGame";
import { WorkplaceSheet } from "../workplace/WorkplaceSheet";
import { BusinessScene } from "./BusinessScene";

/** Votre entreprise en image, avec son niveau et sa place dans la zone. */
export function SceneCard() {
  const { game } = useGame();
  const [isOpen, setIsOpen] = useState(false);
  const [isVisiting, setIsVisiting] = useState(false);
  const passage = useGameStore((state) => state.passage);
  const summary = useGameStore((state) => state.summary);
  const earned = (summary?.moments ?? []).reduce((total, { kind, amount }) => total + (kind === "cash" ? (amount ?? 0) : 0), 0);
  const level = levelView(game);
  const present = currentStaff(game).filter((employee) => isAtWork(employee, game.currentDate));
  return (
    <section className="relative -mt-3 border-b border-line bg-card">
      <button type="button" aria-label="Voir vos locaux" onClick={() => setIsVisiting(true)} className="relative block w-full text-left">
      <BusinessScene
        companyName={game.company.name}
        region={game.company.region}
        sectorId={game.company.sectorId}
        month={monthOf(game.currentDate)}
        weather={game.weather}
        stage={companyStage(game)}
        staffNames={present.map(({ name }) => name)}
        vehicles={game.assets.filter(({ kind }) => kind === "vehicle").length}
        fittingIds={game.workplace.fittings.map(({ id }) => id)}
        passing={passage?.duration ?? 0}
        isResting={isOwnerOff(game, game.currentDate)}
      />
        <span className="absolute top-4 right-3 rounded-md bg-card px-2.5 py-1 text-sm font-semibold text-accent">Vos locaux</span>
      </button>
      {passage === null && earned > 0 && (
        <p key={game.currentDate} aria-hidden="true" className="scene-gain pointer-events-none absolute top-14 right-3 rounded-md bg-accent px-2.5 py-1 text-lg font-bold text-white">
          +{formatMoney(earned)}
        </p>
      )}
      <button type="button" aria-label={`Niveau ${level.number}, ${level.title}, ${ownRank(game)}e de la zone`} onClick={() => setIsOpen(true)} className="block min-h-12 w-full px-4 pt-2.5 pb-3 text-left active:bg-paper">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 text-[15px] leading-snug font-bold">
            {level.number}. {level.title}
          </span>
          <span className="shrink-0 text-sm font-semibold text-accent">{ownRank(game)}e de la zone</span>
        </span>
        <span className="mt-1 flex items-center gap-3">
          <span className="flex-1">
            <Meter value={level.share} />
          </span>
          <span className="shrink-0 text-sm text-muted">
            {level.nextAt === null ? "Niveau maximal" : `${formatNumber(level.experience)} / ${formatNumber(level.nextAt)} points`}
          </span>
        </span>
      </button>
      {isVisiting && <WorkplaceSheet onClose={() => setIsVisiting(false)} />}
      {isOpen && <CompanySheet onClose={() => setIsOpen(false)} />}
    </section>
  );
}
