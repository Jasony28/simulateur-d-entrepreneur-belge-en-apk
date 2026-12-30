import type { TabId } from "../../store/gameStore";

const TABS = [
  { id: "dashboard", label: "Accueil", icon: "M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 8h6V4h-6z" },
  { id: "contracts", label: "Contrats", icon: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7" },
  { id: "team", label: "Équipe", icon: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6M18 14.5c2.1.8 3.5 2.8 3.5 5.5" },
  { id: "bank", label: "Banque", icon: "M3 9.5 12 4l9 5.500zM5 10v8M10 10v8M14 10v8M19 10v8M3 20.500h18" },
  { id: "settings", label: "Réglages", icon: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M9 19.500a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5" },
] as const satisfies readonly { readonly id: TabId; readonly label: string; readonly icon: string }[];

interface TabBarProps {
  readonly active: TabId;
  readonly onChange: (tab: TabId) => void;
}

export function TabBar({ active, onChange }: TabBarProps) {
  return (
    <nav className="pb-safe px-safe border-t border-line bg-card">
      <div className="mx-auto flex max-w-xl">
        {TABS.map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            aria-current={id === active ? "page" : undefined}
            onClick={() => onChange(id)}
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 border-t-2 text-xs font-semibold ${
              id === active ? "border-accent text-accent" : "border-transparent text-muted"
            }`}
          >
            <svg viewBox="0 0 24 24" className="size-6 fill-none stroke-current" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={icon} />
            </svg>
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}
