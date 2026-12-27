import type { ReactNode } from "react";

const BUTTON_STYLES = {
  primary: "bg-accent text-white active:bg-[#185539] disabled:bg-line disabled:text-muted",
  secondary: "border border-[#9fb0aa] bg-card text-ink active:bg-paper disabled:text-muted disabled:opacity-60",
  danger: "border border-danger bg-card text-danger active:bg-danger-soft",
} as const;

interface ButtonProps {
  readonly children: ReactNode;
  readonly onClick: () => void;
  readonly variant?: keyof typeof BUTTON_STYLES;
  readonly disabled?: boolean;
  readonly className?: string;
}

export function Button({ children, onClick, variant = "primary", disabled = false, className = "" }: ButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-12 rounded-md px-4 py-2 text-[15px] leading-tight font-semibold ${BUTTON_STYLES[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

interface SegmentedProps<T extends string> {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}

export function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
      <div className="flex overflow-hidden rounded-md border border-[#9fb0aa] bg-card">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={`min-h-12 flex-1 border-l border-line px-1.5 text-sm leading-tight font-medium first:border-l-0 ${
              option.value === value ? "bg-accent text-white" : "text-ink"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

interface AmountInputProps {
  readonly label: string;
  readonly hint?: string;
  /** En euros entiers. */
  readonly value: number;
  readonly step: number;
  readonly minimum?: number;
  readonly onChange: (value: number) => void;
}

export function AmountInput({ label, hint, value, step, minimum = 0, onChange }: AmountInputProps) {
  const change = (next: number): void => onChange(Math.max(minimum, next));
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-semibold">{label}</span>
        <span className="flex overflow-hidden rounded-md border border-[#9fb0aa] bg-card focus-within:border-accent">
          <input
            type="number"
            inputMode="numeric"
            value={value === 0 ? "" : value}
            placeholder="0"
            onChange={(event) => onChange(Math.max(0, Math.round(Number(event.target.value) || 0)))}
            onBlur={() => change(value)}
            className="min-h-12 w-full min-w-0 flex-1 bg-transparent px-3 text-lg font-semibold outline-none"
          />
          <span className="self-center pr-3 text-muted">EUR</span>
          <button
            type="button"
            aria-label={`Diminuer de ${step} euros`}
            onClick={() => change(value - step)}
            className="w-12 border-l border-line text-xl active:bg-paper"
          >
            −
          </button>
          <button
            type="button"
            aria-label={`Augmenter de ${step} euros`}
            onClick={() => change(value + step)}
            className="w-12 border-l border-line text-xl active:bg-paper"
          >
            +
          </button>
        </span>
      </label>
      {hint !== undefined && <p className="mt-1.5 text-sm text-muted">{hint}</p>}
    </div>
  );
}
