import type { RandomEventTemplate, SectorConfig, SectorId } from "../../types/game";
import type { Widen } from "../widen";
import commonEventsJson from "../commonEvents.json";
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

/** Aléas de toute entreprise : litige, panne grave, départ, hausse de prix, contrôle TVA. */
const checkedEvents: readonly Widen<RandomEventTemplate>[] = commonEventsJson;
const commonEvents = checkedEvents as readonly RandomEventTemplate[];

const withCommonEvents = (sector: SectorConfig): SectorConfig => ({
  ...sector,
  events: [...sector.events, ...commonEvents],
});

const own = checked as Readonly<Record<SectorId, SectorConfig>>;

export const sectors: Readonly<Record<SectorId, SectorConfig>> = {
  cleaning: withCommonEvents(own.cleaning),
  landscaping: withCommonEvents(own.landscaping),
  transport: withCommonEvents(own.transport),
  construction: withCommonEvents(own.construction),
  tech: withCommonEvents(own.tech),
};

/** Ordre de l'écran de choix. */
export const sectorChoices: readonly SectorConfig[] = Object.values(sectors);
