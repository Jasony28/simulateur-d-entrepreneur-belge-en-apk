import { App } from "@capacitor/app";

export interface ModalStack {
  /** Déclare une modale ouverte. Renvoie la fonction à appeler quand elle se ferme. */
  readonly open: (close: () => void) => () => void;
  /** Ferme la modale du dessus ; faux s'il n'y en a aucune. */
  readonly closeTop: () => boolean;
}

export function createModalStack(): ModalStack {
  let layers: readonly { readonly close: () => void }[] = [];
  return {
    open: (close) => {
      const layer = { close };
      layers = [...layers, layer];
      return () => {
        layers = layers.filter((existing) => existing !== layer);
      };
    },
    closeTop: () => {
      const top = layers.at(-1);
      if (top === undefined) return false;
      layers = layers.slice(0, -1);
      top.close();
      return true;
    },
  };
}

/**
 * Bouton ou geste Retour Android : ferme la modale active, sinon exécute `beforeExit`
 * (sauvegarde) puis quitte. Renvoie la désinscription.
 */
export async function handleAndroidBack(
  modals: ModalStack,
  beforeExit: () => Promise<void>,
): Promise<() => Promise<void>> {
  const listener = await App.addListener("backButton", () => {
    if (modals.closeTop()) return;
    void beforeExit().finally(() => App.exitApp());
  });
  return () => listener.remove();
}
