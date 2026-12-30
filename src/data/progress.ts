/** Données de progression : niveaux, talents, classement et négociation. */
import type { HagglingConfig, ProgressConfig, Talent } from "../types/progress";
import hagglingJson from "./haggling.json";
import progressJson from "./progress.json";
import talentsJson from "./talents.json";
import type { Widen } from "./widen";

const checkedTalents: readonly Widen<Talent>[] = talentsJson;
const checkedProgress: Widen<ProgressConfig> = progressJson;
const checkedHaggling: Widen<HagglingConfig> = hagglingJson as Widen<HagglingConfig>;

export const talents = checkedTalents as readonly Talent[];
export const progressConfig = checkedProgress as ProgressConfig;
export const haggling = checkedHaggling as HagglingConfig;
