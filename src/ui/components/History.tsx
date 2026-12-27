import { useState } from "react";
import { eventHistory, type HistoryTopic } from "../../engine/history";
import { useGameStore } from "../../store/gameStore";
import { formatDateWithYear, formatMoney } from "../format";
import { useGame } from "../useGame";
import { Button, Segmented } from "./controls";
import { Empty, Sheet } from "./layout";

const TOPICS: readonly { readonly value: HistoryTopic; readonly label: string }[] = [
  { value: "all", label: "Tout" },
  { value: "money", label: "Argent" },
  { value: "team", label: "Équipe" },
  { value: "customers", label: "Clients" },
  { value: "controls", label: "Contrôles" },
];

const PAGE_SIZE = 40;

/** Journal des événements des derniers mois, avec les décisions prises. */
export function HistoryButton({ topic }: { readonly topic: HistoryTopic }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className="mt-2 mb-1 w-full" onClick={() => setIsOpen(true)}>
        Voir l'historique
      </Button>
      {isOpen && <HistorySheet initialTopic={topic} onClose={() => setIsOpen(false)} />}
    </>
  );
}

function HistorySheet({
  initialTopic,
  onClose,
}: {
  readonly initialTopic: HistoryTopic;
  readonly onClose: () => void;
}) {
  const { game } = useGame();
  const openEvent = useGameStore((state) => state.openEvent);
  const [topic, setTopic] = useState(initialTopic);
  const [shown, setShown] = useState(PAGE_SIZE);
  const entries = eventHistory(game, topic);
  return (
    <Sheet title="Historique" subtitle="Événements et décisions des treize derniers mois" onClose={onClose}>
      <Segmented
        label="Sujet"
        options={TOPICS}
        value={topic}
        onChange={(value) => {
          setTopic(value);
          setShown(PAGE_SIZE);
        }}
      />
      <div className="mt-3">
        {entries.length === 0 && <Empty>Rien sur ce sujet pour l'instant.</Empty>}
        {entries.slice(0, shown).map(({ event, decision }) => (
          <button
            key={event.id}
            type="button"
            onClick={() => {
              onClose();
              openEvent(event.id);
            }}
            className="block w-full border-t border-line py-2.5 text-left first:border-t-0 active:bg-paper"
          >
            <span className="flex justify-between gap-3">
              <span className="text-[15px] font-semibold">{event.title}</span>
              {event.amount !== null && (
                <span className="shrink-0 text-[15px] font-semibold">{formatMoney(event.amount)}</span>
              )}
            </span>
            <span className="block text-sm text-muted">{formatDateWithYear(event.raisedOn)}</span>
            <span className="block text-sm leading-snug">{event.body}</span>
            {decision !== null && (
              <span className="block text-sm font-semibold text-accent">Décision : {decision}</span>
            )}
          </button>
        ))}
        {entries.length > shown && (
          <Button variant="secondary" className="mt-3 w-full" onClick={() => setShown(shown + PAGE_SIZE)}>
            Afficher la suite
          </Button>
        )}
      </div>
    </Sheet>
  );
}
