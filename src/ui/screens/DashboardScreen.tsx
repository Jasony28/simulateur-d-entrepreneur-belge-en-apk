import { addDays } from "../../engine/calendar";
import { openOpportunities, workload } from "../../engine/contracts";
import { forecastCash, upcomingDeadlines, winterCushion } from "../../engine/forecast";
import { isAwaitingAnswer } from "../../engine/pacing";
import { isBlocked } from "../../engine/simulation";
import { voicemailFor } from "../../engine/voicemail";
import { useGameStore } from "../../store/gameStore";
import type { PeriodSummary } from "../../store/feedback";
import type { RandomEvent } from "../../types/game";
import { CleaningHub } from "../cleaning/CleaningHub";
import { Button } from "../components/controls";
import { BankruptcyReport } from "../components/CrisisSections";
import { HistoryButton } from "../components/History";
import { CareerSection } from "../components/CareerSection";
import { LocalNews } from "../components/LocalNews";
import { OwnerSection } from "../components/OwnerSection";
import { Empty, Row, Section } from "../components/layout";
import { SectorPanel } from "../components/SectorPanel";
import { formatDate, formatMoney, formatNumber } from "../format";
import { useGame } from "../useGame";

const ALERT_DAYS = 14;
const MAX_ALERTS = 6;

function describeStop({ reason, label }: NonNullable<PeriodSummary["stop"]>): string {
  switch (reason) {
    case "event":
      return `Arrêt : ${label ?? "un événement"}.`;
    case "tax_deadline":
      return `Arrêt : ${label ?? "une échéance"} à payer demain.`;
    case "cash_alert":
      return "Arrêt : risque de découvert dans les prochaines semaines.";
    case "limit":
      return "Rien de particulier pendant cette période.";
    case "blocked":
      return "Une décision vous attend.";
  }
}

export function DashboardScreen() {
  const { game, config } = useGame();
  const summary = useGameStore((state) => state.summary);
  const { weeklyCapacityHours, weeklyCommittedHours, peakWeeklyHours } = workload(game, config);
  const isOverloaded = weeklyCommittedHours > weeklyCapacityHours;
  const nextDeadline = upcomingDeadlines(game, config)[0];
  const forecast = forecastCash(game, config);
  const cushion = winterCushion(game, config);
  const lastMonth = game.monthlyMetrics.at(-1);

  return (
    <>
      <LocalNews />
      {summary !== null && (
        <p className="px-4 text-sm text-muted" role="status">
          {summary.days} jour{summary.days > 1 ? "s" : ""} passé{summary.days > 1 ? "s" : ""}. Encaissé :{" "}
          <strong className="text-ink">{formatMoney(summary.received)}</strong>
          {summary.signed > 0 && `. Devis signés : ${summary.signed}`}
          {summary.rejected > 0 && `. Devis refusés : ${summary.rejected}`}
          {summary.stop !== null && <span className="block">{describeStop(summary.stop)}</span>}
        </p>
      )}

      <BankruptcyReport />
      <Alerts />
      <CareerSection />
      <OwnerSection />

      <Section title="Situation">
        <Row
          label="Demandes de devis à traiter"
          value={openOpportunities(game).filter(({ status }) => status === "draft").length}
        />
        <Row
          label="Heures vendues par semaine"
          detail={
            isOverloaded
              ? "Vous manquez de bras : des heures ne seront pas prestées."
              : "Vous et votre équipe présente."
          }
          value={`${formatNumber(weeklyCommittedHours)} h`}
          valueDetail={`sur ${formatNumber(weeklyCapacityHours)} h`}
          tone={isOverloaded ? "danger" : "normal"}
        />
        {peakWeeklyHours > weeklyCommittedHours + 2 && (
          <Row
            label="En haute saison"
            detail="Vos contrats réguliers, au mois le plus chargé"
            value={`${formatNumber(peakWeeklyHours)} h`}
            valueDetail="par semaine"
            tone={peakWeeklyHours > weeklyCapacityHours ? "warn" : "normal"}
          />
        )}
        <Row label="Réputation" value={`${game.company.reputation} / 100`} />
        <Row
          label="Solde le plus bas d'ici 45 jours"
          detail={`Prévu le ${formatDate(forecast.lowestOn)}`}
          value={formatMoney(forecast.lowestBalance)}
          tone={forecast.risk === "high" ? "danger" : forecast.risk === "medium" ? "warn" : "normal"}
        />
        {cushion !== null && (
          <Row
            label="À garder pour la basse saison"
            detail={`Du ${formatDate(cushion.startsOn)} au ${formatDate(cushion.endsOn)}, avec l'équipe et les contrats actuels`}
            value={formatMoney(cushion.need)}
            valueDetail={cushion.missing > 0 ? `manque ${formatMoney(cushion.missing)}` : "couvert"}
            tone={cushion.missing > 0 ? "warn" : "normal"}
          />
        )}
        {nextDeadline !== undefined && (
          <Row
            label="Prochaine échéance"
            detail={nextDeadline.label}
            value={formatMoney(nextDeadline.amount)}
            valueDetail={formatDate(nextDeadline.dueOn)}
            tone={nextDeadline.isOverdue ? "danger" : "normal"}
          />
        )}
        {lastMonth !== undefined && (
          <Row
            label="Résultat du mois dernier"
            detail="Facturé moins charges, avant impôt"
            value={formatMoney(lastMonth.operatingResult)}
            tone={lastMonth.operatingResult < 0 ? "danger" : "normal"}
          />
        )}
      </Section>

      <CleaningHub />
      <SectorPanel />
    </>
  );
}

function Alerts() {
  const { game } = useGame();
  const openEvent = useGameStore((state) => state.openEvent);
  const isPending = (event: RandomEvent): boolean => isAwaitingAnswer(game, event);
  const since = addDays(game.currentDate, -ALERT_DAYS);
  const alerts = [...game.events]
    .reverse()
    .filter((event) => isPending(event) || (event.raisedOn >= since && event.kind !== "quote_rejected"))
    .sort((a, b) => Number(isPending(b)) - Number(isPending(a)))
    .slice(0, MAX_ALERTS);

  return (
    <Section title="Alertes et messages">
      {alerts.length === 0 && <Empty>Rien à signaler. Répondez aux demandes de devis dans Contrats.</Empty>}
      {alerts.map((event) => (
        <button
          key={event.id}
          type="button"
          onClick={() => openEvent(event.id)}
          className="flex min-h-12 w-full items-center justify-between gap-3 border-t border-line py-2 text-left first:border-t-0 active:bg-paper"
        >
          <span className="min-w-0">
            <span className={`block text-[15px] font-semibold ${event.severity === "critical" ? "text-danger" : ""}`}>
              {event.title}
            </span>
            <span className="block truncate text-sm text-muted">{event.body}</span>
          </span>
          <span className="shrink-0 text-right text-sm font-semibold text-accent">
            {isPending(event) ? "Décider" : voicemailFor(event, game.events) ? "Écouter" : formatDate(event.raisedOn)}
          </span>
        </button>
      ))}
      <HistoryButton topic="all" />
    </Section>
  );
}

/** Barre fixe au-dessus des onglets, visible sur le tableau de bord. */
export function TimeControls() {
  const { game } = useGame();
  const advance = useGameStore((state) => state.advance);
  const advanceToNextEvent = useGameStore((state) => state.advanceToNextEvent);
  const leaveToLaunch = useGameStore((state) => state.leaveToLaunch);
  const blocked = isBlocked(game);
  const isOver = game.company.status === "bankrupt";
  return (
    <div className="px-safe border-t border-line bg-card">
      <div className="mx-auto max-w-xl px-4 py-2.5">
        {isOver ? (
          <Button className="w-full" onClick={leaveToLaunch}>
            Quitter et créer une autre entreprise
          </Button>
        ) : (
          <>
            {blocked && <p className="mb-2 text-sm text-danger">Une décision vous attend dans les alertes.</p>}
            <div className="grid grid-cols-2 gap-2">
              <Button className="col-span-2 px-2!" disabled={blocked} onClick={advanceToNextEvent}>
                Avancer jusqu'au prochain événement
              </Button>
              <Button variant="secondary" className="px-1!" disabled={blocked} onClick={() => advance(1)}>
                Jour suivant
              </Button>
              <Button variant="secondary" className="px-1!" disabled={blocked} onClick={() => advance(7)}>
                Semaine suivante
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
