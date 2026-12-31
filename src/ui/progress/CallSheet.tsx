import { useEffect, useRef } from "react";
import { haggling } from "../../data/progress";
import { customerName, serviceOf } from "../../engine/contracts";
import { argue, closeDeal, hangUp, personalityOf } from "../../engine/haggling";
import { marginOf } from "../../engine/quotes";
import { talentValue } from "../../engine/talents";
import { useGameStore } from "../../store/gameStore";
import { Button } from "../components/controls";
import { Sheet } from "../components/layout";
import { WorkloadIfSignedRow } from "../components/WorkloadRow";
import { formatMoney, formatPercent } from "../format";
import { Avatar, type Mood } from "../scene/Avatar";
import { useGame } from "../useGame";
import { useTween } from "../useTween";

/** Négociation en direct : cerner le client, faire monter son prix, signer avant qu'il raccroche. */
export function CallSheet() {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const { call } = game.progress;
  const quote = game.quotes.find(({ id }) => id === call?.quoteId);
  const end = useRef<HTMLDivElement>(null);
  const shownOffer = useTween(call?.offer ?? 0);
  const lineCount = call?.lines.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lineCount]);
  if (call === null || quote === undefined) return null;

  const { status, patience, offer, openingOffer, usedArgumentIds, lines, ceiling } = call;
  const isOver = status === "lost" || status === "signed";
  const maxPatience = haggling.patience + talentValue(game, "patience");
  const name = customerName(game, quote.customerId);
  const service = serviceOf(quote.serviceTemplateId, config);
  const unit = service?.billing === "monthly_recurring" ? " par mois" : "";
  const mood: Mood = status === "lost" ? "cross" : status === "signed" ? "happy" : patience <= 1 ? "cross" : "calm";
  const margin = marginOf(quote, offer);
  const leave = (): void => act(hangUp);

  return (
    <Sheet
      title={name}
      subtitle={service?.label ?? ""}
      onClose={leave}
      footer={
        isOver ? (
          <Button className="w-full" onClick={leave}>
            {status === "signed" ? "Au travail" : "Tant pis"}
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {status === "open" &&
              haggling.arguments.map(({ id, label }) => (
                <Button key={id} variant="secondary" className="px-1.5! text-sm!" onClick={() => act((state) => argue(state, id))}>
                  {label}
                  {usedArgumentIds.includes(id) && <span className="block text-[13px] font-normal text-warn">Déjà essayé</span>}
                </Button>
              ))}
            <Button className="col-span-2" onClick={() => act(closeDeal)}>
              Signer à {formatMoney(offer)}
            </Button>
          </div>
        )
      }
    >
      <div className="sticky -top-4 z-10 -mx-4 -mt-4 border-b border-line bg-card px-4 pt-3 pb-3">
      <div className="flex items-center gap-3">
        <Avatar name={name} size={56} mood={mood} />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">{status === "signed" ? "Signé à" : "Son offre"}, HTVA</p>
          <p className={`text-[26px] leading-tight font-bold ${status === "lost" ? "text-muted line-through" : ""}`}>{formatMoney(shownOffer)}<span className="text-base font-semibold">{unit}</span></p>
          <p className={`text-sm ${margin < 0 ? "font-semibold text-danger" : "text-muted"}`}>
            {offer > openingOffer && <span className="font-semibold text-accent">+{formatMoney(offer - openingOffer)}. </span>}
            Marge {formatPercent(margin)}
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 text-sm">
        <span className="font-semibold">{isOver ? `Client ${personalityOf(call)?.label.toLowerCase() ?? ""}` : "Patience du client"}</span>
        {!isOver && (
          <span className="flex gap-1.5" role="img" aria-label={`${patience} sur ${maxPatience}`}>
            {Array.from({ length: maxPatience }, (_, index) => (
              <span key={index} className={`h-2.5 w-7 rounded-sm ${index < patience ? (patience === 1 ? "bg-danger" : "bg-accent") : "bg-line"}`} />
            ))}
          </span>
        )}
      </div>
      {talentValue(game, "read_ceiling") > 0 && !isOver && (
        <p className="mt-1 text-sm text-muted">Votre sixième sens dit : il peut aller jusqu'à {formatMoney(ceiling)}.</p>
      )}
      </div>
      {!isOver && <WorkloadIfSignedRow offer={quote} />}
      <div className="mt-3 grid gap-2" aria-live="polite">
        {lines.map(({ isOwn, text }, index) => (
          <p
            key={index}
            className={`rise-in max-w-[86%] rounded-lg px-3 py-2 text-[15px] leading-snug ${isOwn ? "justify-self-end bg-accent text-white" : "justify-self-start bg-paper"}`}
            style={{ animationDelay: isOwn ? "0ms" : "180ms" }}
          >
            {text}
          </p>
        ))}
        <div ref={end} />
      </div>
      {lineCount === 1 && (
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Un bon argument fait monter le prix, un mauvais use la patience deux fois plus vite. Son ton vous dit à qui vous parlez.
        </p>
      )}
    </Sheet>
  );
}
