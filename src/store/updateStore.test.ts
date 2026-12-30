import { beforeEach, describe, expect, it, vi } from "vitest";
import { findUpdate, installUpdate, type AvailableUpdate } from "../platform/update";
import { useUpdateStore } from "./updateStore";

vi.mock("../platform/update", () => ({ canUpdate: () => true, findUpdate: vi.fn(), installUpdate: vi.fn() }));
vi.mock("./gameStore", () => ({ useGameStore: { getState: () => ({ saveNow: async () => undefined, saveStatus: "saved" }) } }));

const update = (version: string, kind: AvailableUpdate["kind"] = "game"): AvailableUpdate => ({
  version,
  kind,
  minimumApp: "0.10.0",
  checksum: version,
  size: 1,
  notes: [],
});

describe("installation d'une mise à jour annoncée plus tôt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUpdateStore.setState({ status: "available", update: update("0.12.0"), percent: 0 });
  });

  it("installe la version publiée maintenant, pas celle annoncée à l'ouverture", async () => {
    vi.mocked(findUpdate).mockResolvedValue(update("0.15.0"));
    await useUpdateStore.getState().install();
    expect(vi.mocked(installUpdate).mock.calls.map(([installed]) => installed)).toEqual([update("0.15.0")]);
  });

  it("propose l'APK si la nouvelle version en demande un", async () => {
    vi.mocked(findUpdate).mockResolvedValue(update("0.16.0", "apk"));
    await useUpdateStore.getState().install();
    expect(installUpdate).not.toHaveBeenCalled();
    expect(useUpdateStore.getState()).toMatchObject({ status: "available", update: { kind: "apk" } });
  });

  it("garde l'annonce et signale l'échec sans connexion", async () => {
    vi.mocked(findUpdate).mockRejectedValue(new Error("hors ligne"));
    await useUpdateStore.getState().install();
    expect(installUpdate).not.toHaveBeenCalled();
    expect(useUpdateStore.getState()).toMatchObject({ status: "failed", update: { version: "0.12.0" } });
  });
});
