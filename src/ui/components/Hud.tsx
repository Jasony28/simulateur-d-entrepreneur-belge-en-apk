import { useState } from "react";
import { addDays } from "../../engine/calendar";
import { invoicedThisYear } from "../../engine/state";
import { useGameStore } from "../../store/gameStore";
import { formatLongDate, formatMoney } from "../format";
import { useGame } from "../useGame";
import { useTween } from "../useTween";

/** Bandeau permanent : l'argent facturé, en banque, réservé et réellement disponible restent séparés. */
export function Hud() {
  const { game } = useGame();
  const passage = useGameStore((state) => state.passage);
  const { finances } = game;
  const duration = Math.max(700, passage?.duration ?? 0);
  const bankBalance = useTween(finances.bankBalance, duration);
  const taxReserve = useTween(finances.taxReserve, duration);
  const availableCash = useTween(finances.availableCash, duration);
  const isShort = availableCash < 0;

  return (
    <header className="pt-safe px-safe bg-slate-bar text-white">
      <div className="mx-auto max-w-xl px-4 pt-2 pb-3">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="truncate font-semibold">{game.company.name}</span>
          <time dateTime={game.currentDate} className="shrink-0 text-on-slate">
            <PassingDate />
          </time>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-3">
          <span className="text-sm text-on-slate">Réellement disponible</span>
          <strong className={`text-[28px] leading-none font-bold ${isShort ? "text-on-slate-danger" : "text-on-slate-accent"}`}>
            {formatMoney(availableCash)}
          </strong>
        </div>

        <BalanceBar bankBalance={bankBalance} reserve={taxReserve} />

        <dl className="mt-2.5 grid grid-cols-3 gap-2">
          <Figure label="Solde bancaire brut" value={bankBalance} isAlert={bankBalance < 0} />
          <Figure label="Réserve due" value={taxReserve} isHatched />
          <Figure label="CA facturé (année)" value={invoicedThisYear(game)} />
        </dl>
      </div>
    </header>
  );
}

/** Le calendrier défile pendant que le temps passe. */
function PassingDate() {
  const { game } = useGame();
  const passage = useGameStore((state) => state.passage);
  const [startDay] = useState(game.dayNumber);
  const day = Math.round(useTween(game.dayNumber - startDay, passage?.duration ?? 0));
  return <>{formatLongDate(addDays(game.currentDate, startDay + day - game.dayNumber))}</>;
}

/** Le solde bancaire en une barre : la part hachurée appartient déjà à l'État et à l'ONSS. */
function BalanceBar({ bankBalance, reserve }: { readonly bankBalance: number; readonly reserve: number }) {
  const total = Math.max(bankBalance, reserve, 1);
  const available = Math.max(0, bankBalance - reserve);
  const missing = Math.max(0, reserve - Math.max(0, bankBalance));
  const percent = (part: number): string => `${(100 * part) / total}%`;
  return (
    <div className="mt-2 flex h-2.5 overflow-hidden rounded-sm bg-[#33424b]" aria-hidden="true">
      <div className="bg-on-slate-accent" style={{ width: percent(available) }} />
      <div className="reserve-hatch" style={{ width: percent(reserve - missing) }} />
      <div className="bg-on-slate-danger" style={{ width: percent(missing) }} />
    </div>
  );
}

interface FigureProps {
  readonly label: string;
  readonly value: number;
  readonly isHatched?: boolean;
  readonly isAlert?: boolean;
}

const Figure = ({ label, value, isHatched = false, isAlert = false }: FigureProps) => (
  <div>
    <dt className="flex items-center gap-1 text-xs leading-tight text-on-slate">
      {isHatched && <span className="reserve-hatch size-2.5 shrink-0 rounded-[2px]" aria-hidden="true" />}
      {label}
    </dt>
    <dd className={`text-base font-semibold ${isAlert ? "text-on-slate-danger" : ""}`}>{formatMoney(value)}</dd>
  </div>
);
