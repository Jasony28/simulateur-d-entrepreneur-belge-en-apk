import type { SectorConfig, SectorId } from "../../types/game";
import type { Widen } from "../widen";
import cleaningJson from "./cleaning.json";

// La compilation échoue ici si cleaning.json ne respecte pas SectorConfig.
const cleaning: Widen<SectorConfig> = cleaningJson;

/** Secteurs jouables. Les autres arrivent à l'étape 4. */
export const sectors: Readonly<Partial<Record<SectorId, SectorConfig>>> = {
  cleaning: cleaning as SectorConfig,
};

/** Ordre et libellés de l'écran de choix. */
export const sectorChoices: readonly { readonly id: SectorId; readonly label: string; readonly committee: string }[] = [
  { id: "cleaning", label: "Nettoyage", committee: "CP 121" },
  { id: "landscaping", label: "Espaces verts", committee: "CP 145.04" },
  { id: "transport", label: "Transport et messagerie", committee: "CP 140.03" },
  { id: "construction", label: "Rénovation et bâtiment", committee: "CP 124" },
  { id: "tech", label: "Agence web et SaaS", committee: "CP 200" },
];
