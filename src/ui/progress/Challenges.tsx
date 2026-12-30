import { useState } from "react";
import { challenges } from "../../data/challenges";
import { sectors } from "../../data/sectors";
import { challengeView } from "../../engine/challenges";
import { useGameStore } from "../../store/gameStore";
import type { Challenge } from "../../types/progress";
import { Button } from "../components/controls";
import { Meter, Row, Section, Sheet } from "../components/layout";
import { formatDateWithYear, formatMoney, formatNumber } from "../format";
import { useGame } from "../useGame";

const STAR = "M12 3l2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3-5.600 3 1.200-6.200L3 9.500l6.300-.8z";
const MONEY: readonly Challenge["metric"][] = ["available_cash", "total_revenue"];
const show = ({ metric }: Challenge, value: number): string => (MONEY.includes(metric) ? formatMoney(value * 100) : formatNumber(value));

export function Stars({ count, size = 20 }: { readonly count: number; readonly size?: number }) {
  return (
    <span className="inline-flex shrink-0 gap-0.5" role="img" aria-label={`${count} étoile${count > 1 ? "s" : ""} sur 3`}>
      {[1, 2, 3].map((rank) => (
        <svg key={rank} viewBox="0 0 24 24" width={size} height={size} fill={rank <= count ? "#d99a1c" : "none"} stroke={rank <= count ? "#d99a1c" : "#8c9ba2"} strokeWidth="1.600" strokeLinejoin="round" aria-hidden="true">
          <path d={STAR} />
        </svg>
      ))}
    </span>
  );
}

/** Choix d'un défi, depuis l'écran d'accueil. */
export function ChallengesSheet({ onClose }: { readonly onClose: () => void }) {
  const best = useGameStore((state) => state.settings.challengeStars);
  const hasGame = useGameStore((state) => state.game !== null);
  const startChallenge = useGameStore((state) => state.startChallenge);
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = challenges.find(({ id }) => id === openId);
  const total = challenges.reduce((sum, { id }) => sum + (best[id] ?? 0), 0);
  if (opened !== undefined) {
    const { title, pitch, goal, sectorId, startingEquity, reputation, debts, months } = opened;
    return (
      <Sheet
        title={title}
        subtitle={sectors[sectorId].label}
        onClose={() => setOpenId(null)}
        footer={
          <>
            {hasGame && <p className="mb-2 text-sm text-muted">La partie enregistrée sera remplacée.</p>}
            <Button className="w-full" onClick={() => startChallenge(opened.id)}>
              Relever le défi
            </Button>
          </>
        }
      >
        <p className="text-base leading-relaxed">{pitch}</p>
        <div className="mt-3">
          <Row label={<span className="font-semibold">{goal}</span>} detail={opened.metric === "available_cash" ? "Sans compter l'argent apporté ou emprunté" : undefined} />
          <Row label="Capital de départ" value={formatMoney(startingEquity * 100)} />
          <Row label="Réputation" value={`${reputation} sur 100`} />
          {debts.map(({ label, amount, dueInDays }) => (
            <Row key={label} label={label} detail={`À payer dans ${dueInDays} jours`} value={formatMoney(amount * 100)} tone="danger" />
          ))}
          {([[3, months.gold], [2, months.silver], [1, months.limit]] as const).map(([count, limit]) => (
            <Row key={count} label={<Stars count={count} />} value={`en ${limit} mois`} />
          ))}
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title="Défis" subtitle={`${total} étoile${total > 1 ? "s" : ""} sur ${challenges.length * 3}`} onClose={onClose}>
      {challenges.map(({ id, title, goal, months }) => (
        <button key={id} type="button" onClick={() => setOpenId(id)} className="flex w-full items-center gap-3 border-t border-line py-3 text-left first:border-t-0 active:bg-paper">
          <span className="min-w-0 flex-1">
            <span className="block text-base font-bold">{title}</span>
            <span className="block text-[15px] leading-snug text-muted">
              {goal} en {months.limit} mois
            </span>
          </span>
          <Stars count={best[id] ?? 0} />
        </button>
      ))}
    </Sheet>
  );
}

/** Avancement du défi, sur l'accueil. */
export function ChallengeCard() {
  const { game, config } = useGame();
  const view = challengeView(game, config);
  if (view === null) return null;
  const { challenge, value, result, daysLeft, starsNow } = view;
  return (
    <Section title={`Défi : ${challenge.title}`}>
      <div className="flex items-baseline justify-between gap-4 text-[15px]">
        <span className="font-semibold">{challenge.goal}</span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <Stars count={result?.stars ?? starsNow} />
          {result === null && <span className="text-sm text-muted">à gagner</span>}
        </span>
      </div>
      {result === null ? (
        <>
          <p className="my-1.5 text-sm text-muted">
            {show(challenge, value)} sur {show(challenge, challenge.target)}, encore {daysLeft} jour{daysLeft > 1 ? "s" : ""}
          </p>
          <div className="pb-2">
            <Meter value={value / challenge.target} />
          </div>
        </>
      ) : (
        <p className="py-1.5 text-sm text-muted">
          {result.stars > 0 ? "Réussi" : "Manqué"} le {formatDateWithYear(result.on)}. La partie continue librement.
        </p>
      )}
    </Section>
  );
}

const VERDICTS = [
  "Le but n'est pas atteint. Le quartier fera semblant de ne pas avoir suivi.",
  "C'est passé, de justesse. Personne ne vérifiera.",
  "Beau parcours. Même votre comptable a levé un sourcil.",
  "Impeccable. On vous demandera bientôt de donner une conférence.",
] as const;

export function ChallengeResultSheet() {
  const { game, config } = useGame();
  const { closePrompt, startChallenge } = useGameStore.getState();
  const view = challengeView(game, config);
  if (view === null || view.result === null) return null;
  const { challenge, value, result } = view;
  const isOver = game.company.status === "bankrupt";
  return (
    <Sheet
      title={result.stars > 0 ? "Défi réussi" : "Défi manqué"}
      subtitle={challenge.title}
      onClose={closePrompt}
      footer={
        <div className="grid gap-2">
          <Button onClick={closePrompt}>{isOver ? "Voir les comptes" : "Continuer cette partie"}</Button>
          {result.stars < 3 && (
            <Button variant="secondary" onClick={() => startChallenge(challenge.id)}>
              Recommencer le défi
            </Button>
          )}
        </div>
      }
    >
      <div className="rise-in py-3 text-center">
        <Stars count={result.stars} size={56} />
      </div>
      <p className="text-center text-base leading-relaxed">{VERDICTS[result.stars]}</p>
      <div className="mt-3">
        <Row label={challenge.goal} value={show(challenge, value)} tone={result.stars > 0 ? "accent" : "danger"} />
      </div>
    </Sheet>
  );
}
