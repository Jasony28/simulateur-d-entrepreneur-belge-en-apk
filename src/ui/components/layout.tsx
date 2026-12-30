import type { ReactNode } from "react";
import { useModalLayer } from "../modals";

interface SectionProps {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}

export function Section({ title, aside, children }: SectionProps) {
  return (
    <section className="border-y border-line bg-card">
      <header className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-2">
        <h2 className="text-[17px] font-bold">{title}</h2>
        {aside !== undefined && <span className="text-right text-sm text-muted">{aside}</span>}
      </header>
      <div className="px-4 pb-3">{children}</div>
    </section>
  );
}

type Tone = "normal" | "muted" | "warn" | "danger" | "accent";

const TONES: Readonly<Record<Tone, string>> = {
  normal: "text-ink",
  muted: "text-muted",
  warn: "text-warn",
  danger: "text-danger",
  accent: "text-accent",
};

interface RowProps {
  readonly label: ReactNode;
  readonly detail?: ReactNode;
  readonly value?: ReactNode;
  readonly valueDetail?: ReactNode;
  readonly tone?: Tone;
  readonly isTotal?: boolean;
}

/** Ligne de tableau : libellé à gauche, montant aligné à droite. */
export function Row({ label, detail, value, valueDetail, tone = "normal", isTotal = false }: RowProps) {
  return (
    <div className={`flex justify-between gap-4 py-2.5 ${isTotal ? "border-t-2 border-ink font-bold" : "border-t border-line first:border-t-0"}`}>
      <div className="min-w-0">
        <div className="text-[15px] leading-snug">{label}</div>
        {detail !== undefined && <div className="text-sm leading-snug font-normal text-muted">{detail}</div>}
      </div>
      <div className={`shrink-0 text-right ${TONES[tone]}`}>
        <div className="text-[15px] leading-snug font-semibold">{value}</div>
        {valueDetail !== undefined && <div className="text-sm leading-snug font-normal">{valueDetail}</div>}
      </div>
    </div>
  );
}

/** Jauge de 0 à 1 ; la valeur est toujours écrite à côté. */
export const Meter = ({ value, isAlert = false }: { readonly value: number; readonly isAlert?: boolean }) => (
  <div className="h-2 overflow-hidden rounded-sm bg-line" aria-hidden="true">
    <div className={`h-full ${isAlert ? "bg-danger" : "bg-accent"}`} style={{ width: `${100 * Math.min(1, Math.max(0, value))}%` }} />
  </div>
);

export const Empty = ({ children }: { readonly children: ReactNode }) => (
  <p className="py-2 text-[15px] text-muted">{children}</p>
);

const TAG_STYLES = {
  neutral: "bg-paper text-muted",
  accent: "bg-accent-soft text-accent",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
} as const;

export const Tag = ({ tone, children }: { readonly tone: keyof typeof TAG_STYLES; readonly children: ReactNode }) => (
  <span className={`inline-block rounded px-1.5 py-0.5 text-[13px] font-semibold ${TAG_STYLES[tone]}`}>{children}</span>
);

interface SheetProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

/** Panneau du bas de l'écran, à portée de pouce. Se ferme avec Retour ou en touchant le fond. */
export function Sheet({ title, subtitle, onClose, children, footer }: SheetProps) {
  useModalLayer(onClose);
  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-end">
      <button type="button" aria-label="Fermer" onClick={onClose} className="absolute inset-0 bg-[#0f171c]/60" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="sheet-in pb-safe relative mx-auto flex max-h-[88%] w-full max-w-xl flex-col rounded-t-xl bg-card text-ink"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line py-3 pr-2 pl-4">
          <div className="min-w-0 pt-1.5">
            <h2 className="text-lg leading-tight font-bold">{title}</h2>
            {subtitle !== undefined && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="min-h-11 shrink-0 px-3 text-[15px] font-semibold text-accent">
            Fermer
          </button>
        </header>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
        {footer !== undefined && <div className="border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
