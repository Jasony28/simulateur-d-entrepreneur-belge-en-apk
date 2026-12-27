import { belgianLaw } from "../data/laws";
import { sectors } from "../data/sectors";
import type { EngineConfig } from "../engine/state";
import type { SectorId } from "../types/game";

/** Données du moteur pour un secteur ; null si ce secteur n'est pas encore jouable. */
export function engineConfigFor(sectorId: SectorId): EngineConfig | null {
  const sector = sectors[sectorId];
  return sector === undefined ? null : { law: belgianLaw, sector };
}
