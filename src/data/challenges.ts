/** Défis proposés à l'écran d'accueil. */
import type { Challenge } from "../types/progress";
import challengesJson from "./challenges.json";
import type { Widen } from "./widen";

const checked: readonly Widen<Challenge>[] = challengesJson;
export const challenges = checked as readonly Challenge[];
