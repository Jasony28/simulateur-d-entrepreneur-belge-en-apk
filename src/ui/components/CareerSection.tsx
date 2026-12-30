import { useState } from "react";
import { badges } from "../../data/life";
import { goalProgress, isForSector, metricValue } from "../../engine/career";
import { progressConfig } from "../../data/progress";
import type { GoalTemplate, Metric } from "../../types/game";
import { formatDateWithYear, formatMoney, formatNumber } from "../format";
import { useGame } from "../useGame";
import { Button } from "./controls";
import { Meter, Row, Section, Sheet } from "./layout";

const MONEY_METRICS: readonly Metric[] = ["monthly_revenue", "total_revenue", "available_cash"];

const formatMetric = (metric: Metric, value: number): string =>
  MONEY_METRICS.includes(metric) ? formatMoney(value * 100) : formatNumber(value);

const describeReward = (reward: GoalTemplate["reward"]): string =>
  [
    ...reward.flatMap((effect) => {
      switch (effect.kind) {
        case "reputation":
          return [`réputation +${effect.delta}`];
        case "energy":
          return [`énergie +${effect.delta}`];
        case "morale":
          return [`moral de l'équipe +${effect.delta}`];
        case "qualified_opportunity":
          return ["un client sérieux"];
        default:
          return [];
      }
    }),
    `${progressConfig.points.goal} points`,
  ].join(", ");

/** Trois objectifs en cours et accès aux badges. */
export function CareerSection() {
  const { game, config } = useGame();
  const [isOpen, setIsOpen] = useState(false);
  const goals = goalProgress(game, config);
  const offered = badges.filter(({ sectors }) => isForSector(sectors, game));
  return (
    <Section title="Objectifs">
      {goals.map(({ goal, template, target, value }) => (
        <div key={goal.id} className="border-t border-line py-2.5 first:border-t-0">
          <div className="flex justify-between gap-4 text-[15px] leading-snug">
            <span className="font-semibold">{template.title}</span>
            <span className="shrink-0">
              {template.metric === "dividends"
                ? "à faire"
                : `${formatMetric(template.metric, value)} / ${formatMetric(template.metric, target)}`}
            </span>
          </div>
          <p className="mb-2 text-sm leading-snug text-muted">{template.description}. Récompense : {describeReward(template.reward)}.</p>
          <Meter value={value / target} />
        </div>
      ))}
      <Button variant="secondary" className="my-2 w-full" onClick={() => setIsOpen(true)}>
        Badges : {game.life.badges.length} sur {offered.length}
      </Button>
      {isOpen && <BadgeSheet onClose={() => setIsOpen(false)} />}
    </Section>
  );
}

function BadgeSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const offered = badges.filter(({ sectors }) => isForSector(sectors, game));
  const earned = new Map(game.life.badges.map(({ id, earnedOn }) => [id, earnedOn]));
  return (
    <Sheet title="Badges" subtitle={`${earned.size} obtenus sur ${offered.length}`} onClose={onClose}>
      {offered.map(({ id, title, description, metric, target }) => {
        const earnedOn = earned.get(id);
        return (
          <Row
            key={id}
            label={<span className={earnedOn === undefined ? "text-muted" : "font-semibold"}>{title}</span>}
            detail={description}
            value={earnedOn === undefined ? `${formatMetric(metric, Math.max(0, metricValue(game, metric, config)))}` : "Obtenu"}
            valueDetail={earnedOn === undefined ? `sur ${formatMetric(metric, target)}` : formatDateWithYear(earnedOn)}
            tone={earnedOn === undefined ? "muted" : "accent"}
          />
        );
      })}
    </Sheet>
  );
}
