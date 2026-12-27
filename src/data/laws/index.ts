import type { LawConfig } from "../../types/game";
import belgiumJson from "./belgium.json";

/** TypeScript lit les littéraux d'un JSON comme `string` : on élargit le type pour comparer les structures. */
type Widen<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends null
        ? null
        : { [K in keyof T]: Widen<T[K]> };

// La compilation échoue ici si un paramètre manque dans belgium.json ou change de type.
const checked: Widen<LawConfig> = belgiumJson;

export const belgianLaw = checked as LawConfig;
