import { useState, type ReactNode } from "react";
import { hasFitting } from "../../engine/fittings";
import { isOwnerOff } from "../../engine/life";
import { toCents } from "../../engine/money";
import { companyStage } from "../../engine/progress";
import { currentStaff, isAtWork } from "../../engine/staffing";
import { buyFitting, cashAfterFitting, dogBusyUntil, dogEnergy, dogMoment, dogNames, fittingObstacle, fittingTemplates, petDog, stageTitles, type FittingObstacle } from "../../engine/workplace";
import { useGameStore } from "../../store/gameStore";
import type { FittingEffectKind, FittingTemplate } from "../../types/workplace";
import { Button } from "../components/controls";
import { Sheet, Tag } from "../components/layout";
import { formatDate, formatMoney, formatRate } from "../format";
import { useGame } from "../useGame";
import { InteriorScene } from "./InteriorScene";

const EFFECT_LABELS: Readonly<Record<FittingEffectKind, string>> = {
  morale: "moral de l'équipe",
  reputation: "réputation",
  demand: "de demandes",
  acceptance: "chances d'accord",
  productivity: "de travail abattu",
  sickness: "de maladies",
  maintenance: "d'entretien du matériel",
  breakdown: "de pannes",
};
const inPoints = (kind: FittingEffectKind): boolean => kind === "morale" || kind === "reputation";

const describeEffects = ({ effects }: FittingTemplate): string =>
  effects
    .map(({ kind, value }) => `${value > 0 ? "+" : "−"}${formatRate(Math.abs(inPoints(kind) ? value : value * 100))}${inPoints(kind) ? "" : " %"} ${EFFECT_LABELS[kind]}`)
    .join(", ");

const STAGE_NEEDS = ["", "Il faut un premier salarié", "Il faut 4 salariés ou votre propre dépôt"] as const;
const explain = (obstacle: FittingObstacle | null, stage: number): string => {
  if (obstacle === "stage") return STAGE_NEEDS[stage] ?? "";
  return obstacle === "cash" ? "Pas assez d'argent en banque" : "Installer";
};

/** Les locaux : vue en coupe, chien, et aménagements à acheter. */
export function WorkplaceSheet({ onClose }: { readonly onClose: () => void }) {
  const { game } = useGame();
  const { fittings } = game.workplace;
  const present = currentStaff(game).filter((employee) => isAtWork(employee, game.currentDate));
  const available = fittingTemplates.filter(({ id }) => !hasFitting(game, id));
  const installed = fittingTemplates.filter(({ id }) => hasFitting(game, id));
  return (
    <Sheet title="Vos locaux" subtitle={`${stageTitles[companyStage(game)] ?? ""}, ${fittings.length} aménagement${fittings.length > 1 ? "s" : ""} sur ${fittingTemplates.length}`} onClose={onClose}>
      <div className="overflow-hidden rounded-md border border-line">
        <InteriorScene
          companyName={game.company.name}
          staffNames={present.map(({ name }) => name)}
          fittingIds={fittings.map(({ id }) => id)}
          isOwnerHere={!isOwnerOff(game, game.currentDate)}
        />
      </div>
      <DogCard />
      {available.length > 0 && <h3 className="mt-5 mb-2 text-[15px] font-bold">À installer</h3>}
      <ul className="grid gap-2.5">
        {available.map((fitting) => (
          <FittingCard key={fitting.id} fitting={fitting} />
        ))}
      </ul>
      {installed.length > 0 && <h3 className="mt-5 mb-1 text-[15px] font-bold">Déjà installé</h3>}
      <ul>
        {installed.map((fitting) => (
          <li key={fitting.id} className="border-t border-line py-2.5 first:border-t-0">
            <span className="block text-[15px] font-semibold">{fitting.title}</span>
            <span className="block text-sm leading-snug text-muted">
              {describeEffects(fitting)}
              {fitting.monthly > 0 && `, ${formatMoney(toCents(fitting.monthly))}/mois`}
            </span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function FittingCard({ fitting }: { readonly fitting: FittingTemplate }) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const [isNaming, setIsNaming] = useState(false);
  const { id, title, description, price, monthly, stage } = fitting;
  const obstacle = fittingObstacle(game, fitting, config);
  const { left, isThin } = cashAfterFitting(game, fitting);
  const buy = (dogName?: string): void => act((state, engine) => buyFitting(state, id, engine, dogName));
  let action: ReactNode = (
    <Button className="mt-2 w-full" variant="secondary" disabled={obstacle !== null} onClick={() => (id === "dog" ? setIsNaming(true) : buy())}>
      {explain(obstacle, stage)}
    </Button>
  );
  if (isNaming && obstacle === null) {
    action = (
      <>
        <p className="mt-2 text-[15px] font-semibold">Comment s'appelle-t-il ?</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {dogNames.map((name) => (
            <Button key={name} variant="secondary" onClick={() => buy(name)}>
              {name}
            </Button>
          ))}
        </div>
      </>
    );
  }
  return (
    <li className="rounded-md border border-line px-3.5 py-3">
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-[15px] font-bold">{title}</span>
        <span className="shrink-0 text-[15px] font-semibold tabular-nums">{formatMoney(toCents(price))}</span>
      </p>
      <p className="mt-0.5 text-sm leading-snug text-muted">{description}</p>
      <p className="mt-1.5 text-sm leading-snug font-semibold text-accent">{describeEffects(fitting)}</p>
      <p className="text-sm text-muted">Prix HTVA{monthly > 0 && `, puis ${formatMoney(toCents(monthly))} par mois`}</p>
      {obstacle === null && (
        <p className={`text-sm ${isThin ? "font-semibold text-warn" : "text-muted"}`}>
          Il vous restera {formatMoney(left)} disponibles{isThin && ", c'est peu"}
        </p>
      )}
      {action}
    </li>
  );
}

function DogCard() {
  const { game } = useGame();
  const act = useGameStore((state) => state.act);
  const { dog } = game.workplace;
  if (dog === null) return null;
  const busyUntil = dogBusyUntil(game);
  return (
    <div className="mt-3 rounded-md bg-paper px-3.5 py-3">
      <p className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-bold">{dog.name}</span>
        <Tag tone="neutral">{dog.pets} pause{dog.pets > 1 ? "s" : ""}</Tag>
      </p>
      <p role="status" className="mt-0.5 text-[15px] leading-snug">
        {dogMoment(game) ?? "Renifle chaque coin du bureau et choisit votre chaise."}
      </p>
      <Button className="mt-2 w-full" variant="secondary" disabled={busyUntil !== null} onClick={() => act((state) => petDog(state))}>
        {busyUntil === null ? `Faire une pause avec ${dog.name}, énergie +${dogEnergy}` : `Il dort jusqu'au ${formatDate(busyUntil)}`}
      </Button>
    </div>
  );
}
