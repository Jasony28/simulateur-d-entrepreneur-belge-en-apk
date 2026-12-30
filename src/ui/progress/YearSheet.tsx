import { useState } from "react";
import { yearReview, type YearGrade, type YearReview } from "../../engine/yearReview";
import { Button } from "../components/controls";
import { Row, Sheet } from "../components/layout";
import { formatMoney, formatMonth, formatPercent, formatShortMonth } from "../format";
import { Avatar } from "../scene/Avatar";
import { useGame } from "../useGame";

const GRADES: Readonly<Record<YearGrade, string>> = {
  A: "bg-accent text-white",
  B: "bg-accent-soft text-accent",
  C: "bg-warn-soft text-warn",
  D: "bg-danger-soft text-danger",
  E: "bg-danger text-white",
};

/** Bilan d'une année : cote, chiffres, mois par mois et mentions. */
export function YearSheet({ year, onClose }: { readonly year: number; readonly onClose: () => void }) {
  const { game } = useGame();
  const review = yearReview(game, year);
  if (review === null) return null;
  const { revenue, previousRevenue, result, best, grade, comment, badges, projects, topCustomer, personOfTheYear } = review;
  const growth = previousRevenue === null || previousRevenue <= 0 ? null : revenue / previousRevenue - 1;
  return (
    <Sheet
      title={`Votre année ${year}`}
      subtitle={game.company.name}
      onClose={onClose}
      footer={
        <Button className="w-full" onClick={onClose}>
          Fermer l'album
        </Button>
      }
    >
      <div className="flex items-center gap-4">
        <span className={`flex size-16 shrink-0 items-center justify-center rounded-md text-4xl font-bold ${GRADES[grade]}`}>{grade}</span>
        <p className="min-w-0 text-base leading-snug">{comment}</p>
      </div>
      <div className="mt-3">
        <Row
          label="Facturé HTVA"
          detail={growth === null ? undefined : `${growth >= 0 ? "+" : "−"}${formatPercent(Math.abs(growth))} sur l'année d'avant`}
          value={formatMoney(revenue)}
        />
        <Row label="Résultat" detail="Avant impôt" value={formatMoney(result)} tone={result < 0 ? "danger" : "accent"} />
      </div>
      <MonthBars months={review.months} best={best} />
      {topCustomer !== null && <Row label="Meilleur client" detail={topCustomer.name} value={formatMoney(topCustomer.revenue)} />}
      {projects > 0 && <Row label="Grands chantiers livrés" value={projects} />}
      {badges > 0 && <Row label="Badges gagnés" value={badges} />}
      {personOfTheYear !== null && (
        <div className="mt-3 flex items-center gap-3 rounded-md bg-accent-soft px-3 py-2.5">
          <Avatar name={personOfTheYear} size={48} mood="happy" />
          <p className="min-w-0 text-[15px] leading-snug">
            <span className="block font-bold">{personOfTheYear}, personne de l'année</span>
            Le trophée est un mug. Il est mérité.
          </p>
        </div>
      )}
    </Sheet>
  );
}

const BAR_HEIGHT = 84;

/** Facturé par mois ; toucher une barre donne son montant. */
function MonthBars({ months, best }: { readonly months: YearReview["months"]; readonly best: string }) {
  const [selected, setSelected] = useState(best);
  const top = Math.max(1, ...months.map(({ revenue }) => revenue));
  const shown = months.find(({ month }) => month === selected);
  return (
    <figure className="my-3 border-y border-line py-3">
      <figcaption className="mb-2 flex items-baseline justify-between gap-3 text-sm">
        <span className="shrink-0 font-semibold">Facturé par mois</span>
        {shown !== undefined && (
          <span className="text-right text-muted">
            {formatMonth(shown.month)} : <span className="font-semibold text-ink">{formatMoney(shown.revenue)}</span>
          </span>
        )}
      </figcaption>
      <div className="flex gap-0.5">
        {months.map(({ month, revenue }) => (
          <button
            key={month}
            type="button"
            aria-label={`${formatMonth(month)} : ${formatMoney(revenue)}`}
            aria-pressed={month === selected}
            onClick={() => setSelected(month)}
            className="min-w-0 flex-1"
          >
            <span className="flex items-end justify-center border-b border-[#9fb0aa]" style={{ height: BAR_HEIGHT }}>
              <span
                className={`block w-full max-w-5 rounded-t ${month === selected ? "bg-accent" : "bg-[#8fb5a3]"}`}
                style={{ height: Math.max(revenue > 0 ? 2 : 0, (Math.max(0, revenue) / top) * BAR_HEIGHT) }}
              />
            </span>
            <span aria-hidden className={`mt-1 block text-xs ${month === selected ? "font-semibold text-ink" : "text-muted"}`}>{formatShortMonth(month).charAt(0).toUpperCase()}</span>
          </button>
        ))}
      </div>
    </figure>
  );
}
