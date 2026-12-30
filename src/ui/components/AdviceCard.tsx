import { useState } from "react";
import { nextAdvice, type AdviceTarget } from "../../engine/advisor";
import { remindAll } from "../../engine/collections";
import { useGameStore } from "../../store/gameStore";
import { useGame } from "../useGame";
import { Button } from "./controls";
import { OwnerSheet } from "./OwnerSection";

const ACTIONS: Readonly<Record<AdviceTarget, string>> = {
  event: "Répondre",
  talent: "Choisir",
  contracts: "Voir",
  team: "Voir",
  bank: "Voir",
  rest: "Voir",
  remind: "Relancer",
};

/** Le geste le plus utile du moment, avec son raccourci. */
export function AdviceCard() {
  const { game, config } = useGame();
  const { act, setTab, openTalents, openEvent } = useGameStore.getState();
  const [isResting, setIsResting] = useState(false);
  const advice = nextAdvice(game, config);
  if (advice === null) return null;
  const { id, title, body, target, eventId } = advice;
  const go = (): void => {
    if (target === "event") openEvent(eventId ?? "");
    else if (target === "talent") openTalents();
    else if (target === "rest") setIsResting(true);
    else if (target === "remind") act(remindAll);
    else if (target !== null) setTab(target);
  };
  return (
    <section aria-label="À faire maintenant" className="mx-4 rounded-md border-l-4 border-accent bg-accent-soft px-3.5 py-3">
      <div key={id} className="rise-in flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base leading-snug font-bold">{title}</h2>
          <p className="text-[15px] leading-snug">{body}</p>
        </div>
        {target !== null && (
          <Button className="shrink-0" onClick={go}>
            {ACTIONS[target]}
          </Button>
        )}
      </div>
      {isResting && <OwnerSheet onClose={() => setIsResting(false)} />}
    </section>
  );
}
