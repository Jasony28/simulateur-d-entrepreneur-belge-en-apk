/** Visage dessiné à partir d'un nom : toujours le même pour la même personne. */
const SKINS = ["#f0c9a8", "#e3b08a", "#c98e64", "#9a6544", "#6f4630"] as const;
const HAIRS = ["#2b2320", "#5a3a26", "#8c5a32", "#c79a5b", "#8d8f91", "#a5482c"] as const;
const CLOTHES = ["#1f6b4a", "#34566b", "#8a5a00", "#7a3b3b", "#4a4f7a", "#55646c"] as const;
const GROUNDS = ["#dfe9e4", "#e6e3d8", "#dde6ec", "#ece0da"] as const;

export function seedOf(name: string): number {
  let hash = 7;
  for (const letter of name) hash = (Math.imul(hash, 31) + (letter.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}
const pick = <T,>(items: readonly T[], seed: number): T => items[seed % items.length] as T;

export const lookOf = (name: string) => {
  const seed = seedOf(name);
  return {
    skin: pick(SKINS, seed),
    hair: pick(HAIRS, seed >>> 4),
    clothes: pick(CLOTHES, seed >>> 8),
    ground: pick(GROUNDS, seed >>> 12),
    cut: (seed >>> 15) % 5,
    hasGlasses: (seed >>> 18) % 4 === 0,
    hasBeard: (seed >>> 21) % 5 === 0,
  };
};

const CUTS = [
  "M10 17c0-8 4-12 10-12s10 4 10 12c-2-4-4-6-6-7-4 2-9 2-14 7z",
  "M9 26c-1-14 3-21 11-21s12 7 11 21l-3-1c0-7-2-11-4-13-4 2-8 2-11 2-1 3-1 7-1 11z",
  "M11 15c1-6 4-9 9-9s8 3 9 9c-6-3-12-3-18 0z",
  "M9 18C8 8 13 3 20 4c8 0 12 5 11 14-1-3-2-5-3-6-5 1-11 0-15-2-1 2-3 4-4 8z",
  "M10 16c-3-5 1-9 4-9 2-4 9-4 11 0 4 0 7 4 5 9-3-4-5-5-10-5s-7 1-10 5z",
] as const;

export type Mood = "calm" | "happy" | "cross";
const MOUTHS: Readonly<Record<Mood, string>> = {
  calm: "M16.5 25.5h7",
  happy: "M15.5 24.5c2 3 7 3 9 0",
  cross: "M16 26.500c2-2 6-2 8 0",
};

export function Avatar({ name, size = 40, mood = "calm" }: { readonly name: string; readonly size?: number; readonly mood?: Mood }) {
  const { skin, hair, clothes, ground, cut, hasGlasses, hasBeard } = lookOf(name);
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} className="shrink-0 rounded-full" aria-hidden="true">
      <rect width="40" height="40" fill={ground} />
      <path d="M5 42c1-9 7-12 15-12s14 3 15 12z" fill={clothes} />
      <path d="M17 26h6v6c-2 2-4 2-6 0z" fill={skin} />
      <ellipse cx="20" cy="19" rx="9" ry="10.500" fill={skin} />
      {hasBeard && <path d="M11.500 20c1 8 4 10 8.500 10s7.500-2 8.500-10c-2 3-4 3.500-8.500 3.500S13.500 23 11.500 20z" fill={hair} />}
      <path d={CUTS[cut]} fill={hair} />
      <circle cx="16.500" cy="19" r="1.200" fill="#1d2830" />
      <circle cx="23.500" cy="19" r="1.200" fill="#1d2830" />
      {mood === "cross" && <path d="M14 16.500l4 1M26 16.500l-4 1" stroke="#1d2830" strokeWidth="1.100" strokeLinecap="round" />}
      {hasGlasses && <path d="M13 19a3.300 3.300 0 1 0 6.600 0a3.300 3.300 0 1 0-6.600 0M20.400 19a3.300 3.300 0 1 0 6.600 0a3.300 3.300 0 1 0-6.600 0" fill="none" stroke="#1d2830" strokeWidth=".9" />}
      <path d={MOUTHS[mood]} fill="none" stroke={hasBeard ? ground : "#1d2830"} strokeWidth="1.300" strokeLinecap="round" />
    </svg>
  );
}
