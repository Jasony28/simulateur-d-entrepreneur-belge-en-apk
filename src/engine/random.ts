/**
 * Générateur mulberry32. L'état est rangé dans GameState : ne jamais appeler
 * Math.random() ni Date.now() dans src/engine/.
 */
export function nextRandom(state: number): { readonly value: number; readonly state: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296, state: next };
}

/** Suite de tirages pour une fonction du moteur ; ranger `state()` dans GameState.rngState à la fin. */
export interface Dice {
  /** Entre 0 (compris) et 1 (exclu). */
  readonly roll: () => number;
  readonly between: (range: { readonly min: number; readonly max: number }) => number;
  /** Entier entre les deux bornes comprises. */
  readonly integer: (range: { readonly min: number; readonly max: number }) => number;
  readonly pick: <T>(items: readonly T[]) => T | undefined;
  readonly state: () => number;
}

export function createDice(initialState: number): Dice {
  let state = initialState;
  const roll = (): number => {
    const next = nextRandom(state);
    state = next.state;
    return next.value;
  };
  return {
    roll,
    between: ({ min, max }) => min + (max - min) * roll(),
    integer: ({ min, max }) => min + Math.floor((max - min + 1) * roll()),
    pick: (items) => items[Math.floor(items.length * roll())],
    state: () => state,
  };
}
