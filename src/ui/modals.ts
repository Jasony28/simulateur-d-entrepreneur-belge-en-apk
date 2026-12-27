import { useEffect, useRef } from "react";
import { createModalStack } from "../platform/backButton";

export const modalStack = createModalStack();

/** Inscrit une modale affichée : le bouton Retour d'Android la fermera en premier. */
export function useModalLayer(onClose: () => void): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => modalStack.open(() => latest.current()), []);
}
