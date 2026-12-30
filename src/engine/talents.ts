/** Effets des talents choisis par le joueur. Sans talent, chaque valeur est nulle. */
import { talents } from "../data/progress";
import type { GameState } from "../types/game";
import type { TalentEffectKind } from "../types/progress";

export const talentValue = ({ progress }: Pick<GameState, "progress">, kind: TalentEffectKind): number =>
  talents
    .filter(({ id, effect }) => effect.kind === kind && progress.talentIds.includes(id))
    .reduce((total, { effect }) => total + effect.value, 0);
