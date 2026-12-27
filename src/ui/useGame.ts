import type { EngineConfig } from "../engine/state";
import { engineConfigFor } from "../store/engineConfig";
import { useGameStore } from "../store/gameStore";
import type { GameState } from "../types/game";

/** Partie en cours et données du moteur. À n'utiliser que sous l'écran de jeu. */
export function useGame(): { readonly game: GameState; readonly config: EngineConfig } {
  const game = useGameStore((state) => state.game);
  const config = game && engineConfigFor(game.company.sectorId);
  if (game === null || config === null) throw new Error("Aucune partie en cours");
  return { game, config };
}
