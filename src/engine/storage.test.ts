import { describe, expect, it, vi } from "vitest";
import { belgianLaw as law } from "../data/laws";
import type { Employee, SaveFile } from "../types/game";
import { createNewGame } from "./newGame";
import {
  CURRENT_SCHEMA_VERSION,
  createAutosave,
  createSaveFile,
  DEFAULT_SETTINGS,
  loadSave,
  migrateSave,
  writeSave,
  type KeyValueStore,
} from "./storage";
import { configFor, playBot, startGame } from "./testBot";

function memoryStore() {
  const values = new Map<string, string>();
  const set = vi.fn(async (key: string, value: string) => void values.set(key, value));
  const store: KeyValueStore = { get: async (key) => values.get(key) ?? null, set };
  return { store, values, set };
}

const game = createNewGame(
  {
    companyName: "Test",
    legalForm: "srl",
    region: "brussels",
    sectorId: "tech",
    startDate: "2027-01-04",
    startingEquity: 1_000_000,
    seed: 7,
  },
  law,
);

describe("sauvegarde", () => {
  it("relit exactement ce qui a été écrit", async () => {
    const { store } = memoryStore();
    expect(await loadSave(store)).toEqual({ status: "empty" });
    const save = createSaveFile(DEFAULT_SETTINGS, game);
    await writeSave(save, store);
    expect(await loadSave(store)).toEqual({ status: "loaded", save });
  });

  it("met de côté une sauvegarde illisible ou trop récente au lieu de la perdre", async () => {
    for (const text of ["{oups", JSON.stringify({ schemaVersion: 999, settings: {}, game: null })]) {
      const { store, values } = memoryStore();
      await store.set("patron-be.save", text);
      expect((await loadSave(store)).status).toBe("unreadable");
      expect(values.get("patron-be.save.unreadable")).toBe(text);
    }
  });

  it("reprend et poursuit une partie de la version 0.3", () => {
    const config = configFor("cleaning");
    const current = playBot(startGame("cleaning", { seed: 4 }), "2027-05-03", config);
    const without = (item: object, keys: readonly string[]): object =>
      Object.fromEntries(Object.entries(item).filter(([key]) => !keys.includes(key)));
    const jobKeys = ["quantities", "dwellingAgeYears", "acceptance", "depositInvoiced", "fuelPriceAtSignature", "priceRatio", "reworkHours"];
    const old = {
      schemaVersion: 1,
      settings: DEFAULT_SETTINGS,
      game: {
        ...without(current, ["operations"]),
        employees: current.employees.map((item) => without(item, ["weatherDays"])),
        quotes: current.quotes.map((item) => without(item, jobKeys)),
        contracts: current.contracts.map((item) => without(item, jobKeys)),
      },
    };
    const migrated = migrateSave(JSON.parse(JSON.stringify(old)) as typeof old) as unknown as SaveFile;
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    if (migrated.game === null) throw new Error("Partie perdue");
    // L'ancienne version ne connaissait ni le prix de référence ni les reprises : valeurs neutres.
    expect(migrated.game.contracts).toEqual(
      current.contracts.map((contract) => ({ ...contract, priceRatio: 1, reworkHours: null })),
    );
    // Le caractère est tiré à la migration ; le contrat de travail ne change pas.
    const job = ({ traits: _traits, morale: _morale, ...rest }: Employee) => rest;
    expect(migrated.game.employees.map(job)).toEqual(current.employees.map(job));
    const later = playBot(migrated.game, "2027-09-30", config);
    expect(later.currentDate).toBe("2027-09-30");
    expect(Number.isInteger(later.finances.bankBalance)).toBe(true);
  });

  it("enchaîne les migrations", () => {
    const old = { schemaVersion: 1, game: null };
    const migrated = migrateSave(old, 3, {
      1: (save) => ({ ...save, settings: {} }),
      2: (save) => ({ ...save, settings: { added: true } }),
    });
    expect(migrated).toEqual({ schemaVersion: 3, game: null, settings: { added: true } });
    expect(() => migrateSave(old, 3, {})).toThrow("Migration manquante");
  });

  it("regroupe les écritures et garde la dernière", async () => {
    vi.useFakeTimers();
    const { store, set } = memoryStore();
    const autosave = createAutosave(() => undefined, store, 500);
    autosave.schedule(createSaveFile(DEFAULT_SETTINGS, null));
    autosave.schedule(createSaveFile(DEFAULT_SETTINGS, game));
    await vi.advanceTimersByTimeAsync(500);
    expect(set).toHaveBeenCalledTimes(1);
    expect(await loadSave(store)).toMatchObject({ save: { game: { currentDate: "2027-01-04" } } });
    await autosave.flush();
    expect(set).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("signale une erreur d'écriture sans bloquer les suivantes", async () => {
    const { store, set } = memoryStore();
    set.mockRejectedValueOnce(new Error("disque plein"));
    const errors: unknown[] = [];
    const autosave = createAutosave((error) => errors.push(error), store, 0);
    autosave.schedule(createSaveFile(DEFAULT_SETTINGS, null));
    await autosave.flush();
    autosave.schedule(createSaveFile(DEFAULT_SETTINGS, game));
    await autosave.flush();
    expect(errors).toHaveLength(1);
    expect((await loadSave(store)).status).toBe("loaded");
  });
});
