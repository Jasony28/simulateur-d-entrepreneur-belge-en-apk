import type { LawConfig } from "../../types/game";
import type { Widen } from "../widen";
import belgiumJson from "./belgium.json";

// La compilation échoue ici si un paramètre manque dans belgium.json ou change de type.
const checked: Widen<LawConfig> = belgiumJson;

export const belgianLaw = checked as LawConfig;
