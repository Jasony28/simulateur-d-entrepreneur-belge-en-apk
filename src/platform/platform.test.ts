import { beforeEach, describe, expect, it, vi } from "vitest";
import { createModalStack, handleAndroidBack } from "./backButton";
import { vibrate } from "./haptics";

const native = vi.hoisted(() => ({
  back: (): void => undefined,
  exitApp: vi.fn(async () => undefined),
  notification: vi.fn(async () => undefined),
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: async (_event: string, listener: () => void) => {
      native.back = listener;
      return { remove: async () => undefined };
    },
    exitApp: native.exitApp,
  },
}));
vi.mock("@capacitor/haptics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@capacitor/haptics")>()),
  Haptics: { notification: native.notification, impact: async () => undefined },
}));

beforeEach(() => vi.clearAllMocks());

describe("bouton Retour", () => {
  it("ferme les modales une à une, puis sauvegarde et quitte", async () => {
    const modals = createModalStack();
    const closed: string[] = [];
    modals.open(() => closed.push("dessous"));
    modals.open(() => closed.push("dessus"));
    const save = vi.fn(async () => undefined);
    await handleAndroidBack(modals, save);

    native.back();
    native.back();
    expect(closed).toEqual(["dessus", "dessous"]);
    expect(save).not.toHaveBeenCalled();

    native.back();
    await vi.waitFor(() => expect(native.exitApp).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("oublie une modale déjà fermée à l'écran", () => {
    const modals = createModalStack();
    modals.open(() => undefined)();
    expect(modals.closeTop()).toBe(false);
  });
});

describe("retours tactiles", () => {
  it("respecte le réglage et ignore les pannes", async () => {
    await vibrate("error", false);
    expect(native.notification).not.toHaveBeenCalled();
    native.notification.mockRejectedValueOnce(new Error("pas de vibreur"));
    await expect(vibrate("error", true)).resolves.toBeUndefined();
    expect(native.notification).toHaveBeenCalledTimes(1);
  });
});
