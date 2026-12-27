/** Données de l'étape 7 : histoires, traits, rival, boutique, objectifs, badges et fil local. */
import type { BadgeTemplate, GoalTemplate, LifestyleConfig, NewsTemplate, Region, SectorId, StoryTemplate, Trait } from "../types/game";
import badgesJson from "./badges.json";
import dilemmasJson from "./dilemmas.json";
import goalsJson from "./goals.json";
import lifestyleJson from "./lifestyle.json";
import newsJson from "./news.json";
import rivalsJson from "./rivals.json";
import teamEventsJson from "./teamEvents.json";
import traitsJson from "./traits.json";
import type { Widen } from "./widen";

export interface RivalNames {
  readonly bosses: readonly string[];
  readonly names: Readonly<Record<SectorId, Readonly<Record<Region, readonly string[]>>>>;
}

// La compilation échoue ici si un fichier ne respecte pas son type.
const checkedStories: readonly Widen<StoryTemplate>[] = [...dilemmasJson, ...teamEventsJson] as readonly Widen<StoryTemplate>[];
const checkedTraits: readonly Widen<Trait>[] = traitsJson;
const checkedLifestyle: Widen<LifestyleConfig> = lifestyleJson;
const checkedNews: readonly Widen<NewsTemplate>[] = newsJson;
const checkedGoals: readonly Widen<GoalTemplate>[] = goalsJson as readonly Widen<GoalTemplate>[];
const checkedBadges: readonly Widen<BadgeTemplate>[] = badgesJson;

export const stories = checkedStories as readonly StoryTemplate[];
export const traits = checkedTraits as readonly Trait[];
export const lifestyle = checkedLifestyle as LifestyleConfig;
export const news = checkedNews as readonly NewsTemplate[];
export const goals = checkedGoals as readonly GoalTemplate[];
export const badges = checkedBadges as readonly BadgeTemplate[];
export const rivals: RivalNames = rivalsJson;
