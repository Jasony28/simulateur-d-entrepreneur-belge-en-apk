import { useEffect, useState } from "react";
import { formatLongDate } from "../format";
import { useGame } from "../useGame";
import { Row, Sheet } from "./layout";

const ROTATION_MS = 7_000;
const ROTATING_ITEMS = 4;

/** Une brève à la fois ; la suite s'ouvre au toucher. */
export function LocalNews() {
  const { game } = useGame();
  const [index, setIndex] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const latestFirst = [...game.life.news].reverse();
  const latestId = latestFirst[0]?.id;
  const count = Math.min(ROTATING_ITEMS, latestFirst.length);

  useEffect(() => {
    setIndex(0);
    if (count < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const timer = setInterval(() => setIndex((current) => (current + 1) % count), ROTATION_MS);
    return () => clearInterval(timer);
  }, [latestId, count]);

  const shown = latestFirst[index] ?? latestFirst[0];
  if (shown === undefined) return null;
  return (
    <>
      <button
        type="button"
        aria-label={`Fil local : ${shown.headline}`}
        onClick={() => setIsOpen(true)}
        className="flex min-h-11 w-full items-center justify-between gap-3 px-4 text-left text-sm active:bg-card"
      >
        <span key={shown.id} className="news-line min-w-0 truncate">
          {shown.headline}
        </span>
        <span className="shrink-0 font-semibold text-accent">Fil local</span>
      </button>
      {isOpen && (
        <Sheet title="Fil local" onClose={() => setIsOpen(false)}>
          {latestFirst.map((item) => (
            <article key={`${item.id}-${item.on}`} className="border-t border-line py-3 first:border-t-0 first:pt-0">
              <h3 className="text-[15px] leading-snug font-semibold">{item.headline}</h3>
              <p className="mt-0.5 text-[15px] leading-snug">{item.body}</p>
              <p className="mt-0.5 text-sm text-muted">{formatLongDate(item.on)}</p>
            </article>
          ))}
          <RivalRows />
        </Sheet>
      )}
    </>
  );
}

function RivalRows() {
  const { game } = useGame();
  const { name, boss, form, reputation } = game.life.rival;
  const mood = form >= 65 ? "En pleine forme" : form <= 42 ? "En difficulté" : "Tient la route";
  return (
    <div className="mt-2 border-t border-line pt-3">
      <h3 className="text-[15px] font-bold">Votre rival</h3>
      <Row label={name} detail={`Dirigé par ${boss}`} value={mood} />
      <Row label="Sa réputation" detail={`La vôtre : ${game.company.reputation}`} value={`${Math.round(reputation)} / 100`} />
    </div>
  );
}
