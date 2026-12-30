import { useEffect, useRef, useState } from "react";

const DURATION_MS = 700;

/** Fait défiler un nombre jusqu'à sa nouvelle valeur ; immédiat si le joueur préfère moins d'animations. */
export function useTween(target: number, duration = DURATION_MS, initial = target): number {
  const [shown, setShown] = useState(initial);
  const current = useRef(initial);
  useEffect(() => {
    const from = current.current;
    if (from === target || duration <= 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      current.current = target;
      setShown(target);
      return undefined;
    }
    const startedAt = performance.now();
    let frame = requestAnimationFrame(function step(now: number): void {
      const share = Math.min(1, Math.max(0, (now - startedAt) / duration));
      current.current = share === 1 ? target : from + (target - from) * (1 - (1 - share) ** 3);
      setShown(current.current);
      if (share < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return shown;
}
