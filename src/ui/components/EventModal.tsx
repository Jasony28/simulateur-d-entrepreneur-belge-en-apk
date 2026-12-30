import { isAwaitingAnswer } from "../../engine/pacing";
import { previewChoice, type ChoicePreview } from "../../engine/scaling";
import { voicemailFor, type Voicemail } from "../../engine/voicemail";
import { useGameStore } from "../../store/gameStore";
import { formatExactMoney, formatLongDate, formatMoney } from "../format";
import { TakeoverDetails } from "../cleaning/TakeoverDetails";
import { Avatar } from "../scene/Avatar";
import { useGame } from "../useGame";
import { Button } from "./controls";
import { Sheet } from "./layout";

const signed = (delta: number): string => (delta > 0 ? `+${delta}` : `−${-delta}`);

const describe = ({ cost, isCostBeforeVat, revenue, energy, morale, reputation, siteQuality, reworkHours, isUncertain }: ChoicePreview): string =>
  [
    cost > 0 && `coût ${formatMoney(cost)}${isCostBeforeVat ? " HTVA" : ""}`,
    revenue > 0 && `à facturer ${formatMoney(revenue)} HTVA`,
    energy !== 0 && `énergie ${signed(energy)}`,
    morale !== 0 && `moral ${signed(morale)}`,
    reputation !== 0 && `réputation ${signed(reputation)}`,
    siteQuality !== 0 && `qualité du chantier ${signed(siteQuality)}`,
    reworkHours > 0 && `${reworkHours} h à refaire`,
    isUncertain && "suite incertaine",
  ]
    .filter((part) => part !== false)
    .join(", ")
    .replace(/^./, (first) => first.toUpperCase());

/** Événement en tête de file : message vocal s'il en a un, puis explication et choix éventuel. */
export function EventModal() {
  const { game, config } = useGame();
  const eventId = useGameStore((state) => (state.passage === null ? state.openEventIds[0] : undefined));
  const closeEvent = useGameStore((state) => state.closeEvent);
  const chooseOption = useGameStore((state) => state.chooseOption);
  const event = game.events.find(({ id }) => id === eventId);
  if (event === undefined) return null;

  const voicemail = voicemailFor(event, game.events);
  // Le visage de la personne concernée : travailleur, client ou rival.
  const customerId = game.quotes.find(({ id }) => id === event.relatedEntityId)?.customerId ?? game.contracts.find(({ id }) => id === event.relatedEntityId)?.customerId;
  const person =
    game.employees.find(({ id }) => id === event.relatedEntityId)?.name ??
    game.customers.find(({ id }) => id === customerId)?.name ??
    (event.kind === "rival" ? game.life.rival.boss : null);
  const canChoose = isAwaitingAnswer(game, event);

  return (
    <Sheet
      key={event.id}
      title={event.title}
      subtitle={formatLongDate(event.raisedOn)}
      onClose={closeEvent}
      footer={
        canChoose ? (
          <div className="grid gap-2">
            {event.choices.map((choice) => {
              const effects = describe(previewChoice(game, choice, event.relatedEntityId, config));
              return (
                <Button key={choice.id} variant="secondary" onClick={() => chooseOption(event.id, choice.id)}>
                  {choice.label}
                  {effects !== "" && <span className="mt-0.5 block text-sm font-normal text-muted">{effects}</span>}
                </Button>
              );
            })}
          </div>
        ) : (
          <Button className="w-full" onClick={closeEvent}>
            J'ai compris
          </Button>
        )
      }
    >
      {voicemail !== null && <VoicemailPlayer voicemail={voicemail} />}
      <div className="flex items-start gap-3">
        {person !== null && voicemail === null && <Avatar name={person} size={52} mood={event.kind === "good_news" ? "happy" : "calm"} />}
        <p className="text-base leading-relaxed">{event.body}</p>
      </div>
      {event.amount !== null && <p className="mt-2 text-2xl font-bold">{formatExactMoney(event.amount)}</p>}
      {canChoose && <TakeoverDetails contractId={event.relatedEntityId} />}
    </Sheet>
  );
}

function VoicemailPlayer({ voicemail: { voiceId, entry } }: { readonly voicemail: Voicemail }) {
  const isPlaying = useGameStore((state) => state.playingVoice === voiceId);
  const playVoice = useGameStore((state) => state.playVoice);
  const stopVoice = useGameStore((state) => state.stopVoice);
  return (
    <section aria-label="Message vocal reçu" className="mb-4 rounded-lg bg-slate-bar p-4 text-white">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm text-on-slate">Message vocal reçu</p>
          <p className="text-[17px] font-bold">{entry.callerLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => (isPlaying ? stopVoice() : playVoice(voiceId))}
          className="min-h-11 rounded-md border border-on-slate px-4 text-[15px] font-semibold active:bg-[#33424b]"
        >
          {isPlaying ? "Arrêter" : "Réécouter"}
        </button>
      </div>
      <Waveform isPlaying={isPlaying} />
      <p className="text-[15px] leading-relaxed">{entry.transcript}</p>
    </section>
  );
}

const WAVE_HEIGHTS = Array.from({ length: 40 }, (_, index) => 25 + ((index * 37 + index * index * 11) % 75));

const Waveform = ({ isPlaying }: { readonly isPlaying: boolean }) => (
  <div className="my-3 flex h-8 items-center gap-[3px]" aria-hidden="true">
    {WAVE_HEIGHTS.map((height, index) => (
      <span
        key={index}
        className={`flex-1 rounded-full ${isPlaying ? "wave-bar bg-on-slate-accent" : "bg-[#6a7b84]"}`}
        style={{ height: `${height}%`, animationDelay: `${(index % 7) * -90}ms` }}
      />
    ))}
  </div>
);
