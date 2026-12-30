/** État de la mise à jour, à part de la partie en cours. */
import { create } from "zustand";
import { canUpdate, findUpdate, installUpdate, type AvailableUpdate } from "../platform/update";
import { useGameStore } from "./gameStore";

/** Le jeu peut rester ouvert plusieurs jours : il revérifie au retour à l'écran. */
const RECHECK_MS = 6 * 3_600_000;

interface UpdateStore {
  readonly status: "idle" | "checking" | "up_to_date" | "offline" | "available" | "installing" | "failed";
  readonly update: AvailableUpdate | null;
  readonly percent: number;
  readonly check: () => Promise<void>;
  readonly install: () => Promise<void>;
}

export const useUpdateStore = create<UpdateStore>()((set, get) => ({
  status: "idle",
  update: null,
  percent: 0,
  check: async () => {
    const { status } = get();
    if (!canUpdate() || status === "checking" || status === "installing") return;
    set({ status: "checking" });
    try {
      const update = await findUpdate();
      set({ update, status: update === null ? "up_to_date" : "available" });
    } catch {
      // Une mise à jour déjà trouvée reste proposée.
      set({ status: get().update === null ? "offline" : "available" });
    }
  },
  install: async () => {
    const { update, status } = get();
    if (update === null || status === "installing") return;
    set({ status: "installing", percent: 0 });
    try {
      await useGameStore.getState().saveNow();
      if (useGameStore.getState().saveStatus === "failed") throw new Error("Partie non enregistrée");
      await installUpdate(update, (percent) => set({ percent }));
    } catch {
      set({ status: "failed" });
    }
  },
}));

export function watchForUpdates(): void {
  let checkedAt = 0;
  const check = (): void => {
    if (document.visibilityState !== "visible" || Date.now() - checkedAt < RECHECK_MS) return;
    checkedAt = Date.now();
    void useUpdateStore.getState().check();
  };
  document.addEventListener("visibilitychange", check);
  check();
}
