import type { SectorConfig, SectorId } from "../../types/game";
import type { Widen } from "../widen";
import cleaningJson from "./cleaning.json";
import constructionJson from "./construction.json";
import landscapingJson from "./landscaping.json";
import techJson from "./tech.json";
import transportJson from "./transport.json";

// La compilation échoue ici si un fichier ne respecte pas SectorConfig.
const checked: Readonly<Record<SectorId, Widen<SectorConfig>>> = {
  cleaning: cleaningJson,
  landscaping: landscapingJson,
  transport: transportJson,
  construction: constructionJson,
  tech: techJson,
};

export const sectors = checked as Readonly<Record<SectorId, SectorConfig>>;

/** Ordre de l'écran de choix. */
export const sectorChoices: readonly SectorConfig[] = Object.values(sectors);
