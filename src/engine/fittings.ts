/** Effet des aménagements déjà installés. Sans dépendance au reste du moteur, qui s'en sert partout. */
import { workplaceConfig } from "../data/workplace";
import type { Asset, Cents, GameState } from "../types/game";
import type { FittingEffectKind, FittingId } from "../types/workplace";

type HasWorkplace = Pick<GameState, "workplace">;

export const hasFitting = ({ workplace }: HasWorkplace, id: FittingId): boolean => workplace.fittings.some((fitting) => fitting.id === id);

/** Somme des effets de ce genre ; 0 sans aménagement. */
export const fittingValue = (state: HasWorkplace, kind: FittingEffectKind): number =>
  workplaceConfig.fittings
    .filter(({ id }) => hasFitting(state, id))
    .flatMap(({ effects }) => effects)
    .reduce((total, effect) => total + (effect.kind === kind ? effect.value : 0), 0);

/** Entretien mensuel d'un matériel, moins cher avec un atelier. */
export const maintenanceCost = (state: HasWorkplace, { monthlyRunningCost }: Asset): Cents =>
  Math.round(monthlyRunningCost * (1 + fittingValue(state, "maintenance")));

/** Valeur comptable de tout ce que l'entreprise possède : matériel et aménagements. */
export const equipmentValue = ({ assets, workplace }: Pick<GameState, "assets" | "workplace">): Cents =>
  assets.reduce((total, asset) => total + (asset.financing === "owned" ? asset.bookValue : 0), 0) +
  workplace.fittings.reduce((total, { bookValue }) => total + bookValue, 0);
