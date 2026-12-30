import type { CleaningConfig } from "../../types/cleaning";
import type { RandomEventTemplate, SectorConfig, SectorId, StoryTemplate } from "../../types/game";
import { stories } from "../life";
import type { Widen } from "../widen";
import commonEventsJson from "../commonEvents.json";
import projectEventsJson from "../projectEvents.json";
import cleaningEventsJson from "../cleaningEvents.json";
import cleaningStoriesJson from "../cleaningStories.json";
import cleaningDeepJson from "./cleaningDeep.json";
import cleaningJson from "./cleaning.json";
import constructionJson from "./construction.json";
import landscapingJson from "./landscaping.json";
import techJson from "./tech.json";
import transportJson from "./transport.json";

type SectorFile = Omit<SectorConfig, "stories" | "cleaning">;

// La compilation échoue ici si un fichier ne respecte pas SectorConfig.
const checked: Readonly<Record<SectorId, Widen<SectorFile>>> = {
  cleaning: cleaningJson,
  landscaping: landscapingJson,
  transport: transportJson,
  construction: constructionJson,
  tech: techJson,
};

/** Aléas de toute entreprise : litige, panne grave, départ, hausse de prix, contrôle TVA. */
const checkedEvents: readonly Widen<RandomEventTemplate>[] = commonEventsJson;
const commonEvents = checkedEvents as readonly RandomEventTemplate[];

/** Imprévus des grands chantiers, déclenchés par projects.ts. */
const checkedProjectEvents: readonly Widen<RandomEventTemplate>[] = projectEventsJson;
const projectEvents = checkedProjectEvents as readonly RandomEventTemplate[];

/** Simulation détaillée du nettoyage : aucun autre secteur ne la reçoit. */
const checkedDeep: Widen<CleaningConfig> = cleaningDeepJson;
const checkedCleaningEvents: readonly Widen<RandomEventTemplate>[] = cleaningEventsJson;
const checkedCleaningStories = cleaningStoriesJson as readonly Widen<StoryTemplate>[];

const withDeepCleaning = (sector: SectorConfig): SectorConfig => {
  const ownStories = checkedCleaningStories as readonly StoryTemplate[];
  return {
    ...sector,
    cleaning: checkedDeep as CleaningConfig,
    stories: [...sector.stories, ...ownStories],
    events: [...sector.events, ...(checkedCleaningEvents as readonly RandomEventTemplate[]), ...ownStories],
  };
};

const withCommonEvents = (sector: SectorFile): SectorConfig => {
  const own = stories.filter(({ story }) => story === null || story.sectors.length === 0 || story.sectors.includes(sector.id));
  return { ...sector, stories: own, events: [...sector.events, ...commonEvents, ...own, ...projectEvents] };
};

const own = checked as Readonly<Record<SectorId, SectorFile>>;

export const sectors: Readonly<Record<SectorId, SectorConfig>> = {
  cleaning: withDeepCleaning(withCommonEvents(own.cleaning)),
  landscaping: withCommonEvents(own.landscaping),
  transport: withCommonEvents(own.transport),
  construction: withCommonEvents(own.construction),
  tech: withCommonEvents(own.tech),
};

/** Ordre de l'écran de choix. */
export const sectorChoices: readonly SectorConfig[] = Object.values(sectors);
