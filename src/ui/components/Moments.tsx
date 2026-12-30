import { useGameStore } from "../../store/gameStore";
import type { MomentKind, PeriodSummary } from "../../store/feedback";
import { formatMoney } from "../format";

const MARKS: Readonly<Record<MomentKind, { readonly path: string; readonly className: string }>> = {
  cash: { path: "M12 4v14M6 12l6 6 6-6", className: "bg-accent-soft text-accent" },
  signed: { path: "M4 18c4 0 5-12 8-12s0 12 3 12 2-6 5-6", className: "bg-accent text-white" },
  lost: { path: "M7 7l10 10M17 7L7 17", className: "bg-line text-muted" },
  goal: { path: "M5 12.500l5 5L19 7", className: "bg-accent text-white" },
  badge: { path: "M12 4l2.500 5 5.500.8-4 3.900 1 5.500-5-2.700-5 2.700 1-5.500-4-3.900 5.500-.8z", className: "bg-warn-soft text-warn" },
};

function describeStop({ reason, label }: NonNullable<PeriodSummary["stop"]>): string {
  switch (reason) {
    case "event":
      return `Arrêt : ${label ?? "un événement"}.`;
    case "tax_deadline":
      return `Arrêt : ${label ?? "une échéance"} à payer demain.`;
    case "cash_alert":
      return "Arrêt : risque de découvert dans les prochaines semaines.";
    case "challenge":
      return "Arrêt : le défi est terminé.";
    case "project":
      return "Arrêt : on vous propose un grand chantier.";
    case "candidates":
      return "Arrêt : des candidats ont répondu à votre annonce.";
    case "level_up":
      return "Arrêt : nouveau niveau.";
    case "new_request":
      return "Arrêt : un client demande un prix, et vous avez le temps.";
    case "month_end":
      return "Arrêt : le mois est clôturé.";
    case "limit":
      return "Rien de particulier pendant cette période.";
    case "blocked":
      return "Une décision vous attend.";
  }
}

const SHOWN = 3;

/** Ce qui s'est passé pendant l'avance, ligne par ligne. */
export function Moments() {
  const summary = useGameStore((state) => state.summary);
  if (summary === null) return null;
  const { days, stop } = summary;
  const moments = summary.moments.slice(0, SHOWN);
  const hidden = summary.moments.length - moments.length;
  return (
    <section aria-label="Pendant ce temps" role="status" className="px-4">
      <p className="text-sm text-muted">
        {days} jour{days > 1 ? "s" : ""} passé{days > 1 ? "s" : ""}. {stop !== null && describeStop(stop)}
      </p>
      {moments.length > 0 && (
        <ul className="mt-2 grid gap-1.5">
          {moments.map(({ id, kind, label, amount }, index) => (
            <li key={id} className="rise-in flex items-center gap-2.5 text-[15px]" style={{ animationDelay: `${index * 140}ms` }}>
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${MARKS[kind].className}`}>
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={MARKS[kind].path} />
                </svg>
              </span>
              <span className="min-w-0 flex-1 leading-snug">{label}</span>
              {amount !== null && <span className={`shrink-0 font-semibold ${kind === "cash" ? "text-accent" : ""}`}>{kind === "cash" ? "+" : ""}{formatMoney(amount)}</span>}
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <p className="mt-1.5 text-sm text-muted">{hidden > 1 ? `Et ${hidden} autres bonnes ou moins bonnes nouvelles.` : "Et une autre nouvelle."}</p>}
    </section>
  );
}
