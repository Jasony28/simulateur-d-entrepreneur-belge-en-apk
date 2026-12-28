import type { ReactNode } from "react";
import type { SiteVerdict } from "../../engine/cleaning/audit";
import type { CleaningConfig, CleaningSite } from "../../types/cleaning";
import { Tag } from "../components/layout";
import { formatNumber } from "../format";
import { useGame } from "../useGame";

/** État et données du module ; null hors du nettoyage. */
export function useCleaning() {
  const { game, config } = useGame();
  const deep = config.sector.cleaning;
  return game.cleaning === null || deep === undefined ? null : { game, config, cleaning: game.cleaning, deep };
}

export const labelOf = (items: readonly { readonly id: string; readonly label: string }[], id: string): string =>
  items.find((item) => item.id === id)?.label ?? id;

export const Heading = ({ children }: { readonly children: ReactNode }) => (
  <h3 className="mt-5 mb-1 text-[15px] font-bold first:mt-0">{children}</h3>
);

export const Note = ({ children }: { readonly children: ReactNode }) => (
  <p className="mt-1.5 text-sm leading-relaxed text-muted">{children}</p>
);

const VERDICTS: Readonly<Record<SiteVerdict, { readonly label: string; readonly tone: "accent" | "warn" | "danger" }>> = {
  profitable: { label: "Rentable", tone: "accent" },
  tight: { label: "Tendu", tone: "warn" },
  sink: { label: "Gouffre caché", tone: "danger" },
};

export const VerdictTag = ({ verdict }: { readonly verdict: SiteVerdict }) => (
  <Tag tone={VERDICTS[verdict].tone}>{VERDICTS[verdict].label}</Tag>
);

/** « 450 m², sol dur, meublé ». */
export const describePremises = (site: CleaningSite, deep: CleaningConfig): string =>
  `${formatNumber(site.surface)} m², ${labelOf(deep.floors, site.floorId).toLowerCase()}, ${labelOf(deep.clutters, site.clutterId).toLowerCase()}`;

/** « Soir, Centre-ville, 3 fois par semaine ». */
export const describeRound = (site: CleaningSite, deep: CleaningConfig): string =>
  `${labelOf(deep.slots, site.slot)}, ${labelOf(deep.zones, site.zone)}${site.visitsPerWeek > 0 ? `, ${site.visitsPerWeek} fois par semaine` : ""}`;

interface ChoiceButtonProps {
  readonly label: ReactNode;
  readonly detail?: ReactNode;
  readonly aside?: ReactNode;
  readonly isOn: boolean;
  readonly onClick: () => void;
}

/** Ligne à cocher dans une liste encadrée. */
export const ChoiceButton = ({ label, detail, aside, isOn, onClick }: ChoiceButtonProps) => (
  <button
    type="button"
    aria-pressed={isOn}
    onClick={onClick}
    className={`flex min-h-12 w-full items-center justify-between gap-3 border-t border-line px-3 py-2 text-left first:border-t-0 ${isOn ? "bg-accent text-white" : ""}`}
  >
    <span className="min-w-0">
      <span className="block text-[15px] leading-snug font-semibold">{label}</span>
      {detail !== undefined && <span className={`block text-sm leading-snug ${isOn ? "" : "text-muted"}`}>{detail}</span>}
    </span>
    {aside !== undefined && <span className="shrink-0 text-right text-sm">{aside}</span>}
  </button>
);

export const ChoiceList = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <fieldset className="mt-4 first:mt-0">
    <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
    <div className="overflow-hidden rounded-md border border-[#9fb0aa]">{children}</div>
  </fieldset>
);
