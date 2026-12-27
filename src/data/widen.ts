/** TypeScript lit les littéraux d'un JSON comme `string` : on élargit le type pour comparer les structures. */
export type Widen<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends null
        ? null
        : { [K in keyof T]: Widen<T[K]> };
