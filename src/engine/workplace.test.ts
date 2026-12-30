import { describe, expect, it } from "vitest";
import type { GameState, SectorId } from "../types/game";
import type { FittingId } from "../types/workplace";
import { equipmentValue, fittingValue, maintenanceCost } from "./fittings";
import { boostFactor } from "./life";
import { acceptanceProbability } from "./quotes";
import { refreshCashPosition } from "./state";
import { createSaveFile, CURRENT_SCHEMA_VERSION, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { accountingGap, configFor, playBot, startGame } from "./testBot";
import { buyFitting, cashAfterFitting, createWorkplace, dogBusyUntil, dogMoment, fittingObstacle, fittingTemplates, petDog, runWorkplace } from "./workplace";

const config = configFor("landscaping");
const rich = (sectorId: SectorId = "landscaping"): GameState => {
  const state = startGame(sectorId, { seed: 1 });
  const owned = { ...state.life, energy: 50, personal: { ...state.life.personal, ownedItemIds: ["premises" as const] } };
  return refreshCashPosition({ ...state, liabilities: [], life: owned, finances: { ...state.finances, bankBalance: 5_000_000 } });
};
const template = (id: FittingId) => {
  const found = fittingTemplates.find((item) => item.id === id);
  if (found === undefined) throw new Error(id);
  return found;
};

describe("aménagements", () => {
  it("ne change rien tant que rien n'est acheté", () => {
    const state = rich();
    expect(runWorkplace({ ...state, currentDate: "2027-01-31" }, config).workplace).toEqual(createWorkplace());
    for (const kind of ["morale", "demand", "productivity", "sickness", "maintenance", "breakdown", "acceptance"] as const) expect(fittingValue(state, kind)).toBe(0);
  });

  it("passe un petit achat en charge et amortit un investissement en cinq ans", () => {
    const coffee = buyFitting(rich(), "coffee", config);
    expect(coffee.workplace.fittings[0]?.bookValue).toBe(0);
    let racks = buyFitting(rich(), "racks", config);
    expect(equipmentValue(racks) - equipmentValue(rich())).toBe(120_000);
    racks = runWorkplace({ ...racks, currentDate: "2027-01-31" }, config);
    expect(racks.workplace.fittings[0]?.bookValue).toBe(118_000);
    for (let month = 0; month < 70; month += 1) racks = runWorkplace(racks, config);
    expect(racks.workplace.fittings[0]?.bookValue).toBe(0);
  });

  it("ne s'achète qu'une fois, avec l'argent et la place nécessaires", () => {
    const state = rich();
    const once = buyFitting(state, "kicker", config);
    expect(buyFitting(once, "kicker", config)).toBe(once);
    expect(cashAfterFitting(state, template("coffee")).left).toBe(state.finances.availableCash - 69_000);
    // 750 € HTVA, soit 907,50 € débités ce soir.
    expect(cashAfterFitting(once, template("coffee")).left).toBe(once.finances.availableCash - 90_750 - 69_000);
    const short = { ...state, finances: { ...state.finances, bankBalance: 150_000, overdraftLimit: 0 } };
    expect(fittingObstacle(short, template("coffee"), config)).toBeNull();
    expect(fittingObstacle(buyFitting(short, "kicker", config), template("coffee"), config)).toBe("cash");
    const poor = { ...state, finances: { ...state.finances, bankBalance: 0, overdraftLimit: 0 } };
    expect(fittingObstacle(poor, template("coffee"), config)).toBe("cash");
    const home = { ...state, employees: [], life: { ...state.life, personal: { ...state.life.personal, ownedItemIds: [] } } };
    expect(fittingObstacle(home, template("meeting"), config)).toBe("stage");
    expect(buyFitting(home, "meeting", config)).toBe(home);
  });

  it("chaque effet annoncé agit", () => {
    const base = rich();
    const all = fittingTemplates.reduce((state, { id }) => buyFitting(state, id, config), base);
    expect(all.workplace.fittings).toHaveLength(fittingTemplates.length);
    expect(all.company.reputation).toBe(base.company.reputation + 2);
    expect(boostFactor(all, "demand")).toBeCloseTo(boostFactor(base, "demand") + 0.04);
    expect(boostFactor(all, "productivity")).toBeCloseTo(boostFactor(base, "productivity") + 0.015);
    expect(boostFactor(all, "sickness")).toBeCloseTo(boostFactor(base, "sickness") - 0.15);
    expect(fittingValue(all, "morale")).toBe(12);
    expect(fittingValue(all, "breakdown")).toBeCloseTo(-0.3);
    const [asset] = base.assets;
    const [quote] = base.quotes;
    if (asset === undefined || quote === undefined) throw new Error("partie vide");
    expect(maintenanceCost(all, asset)).toBe(Math.round(asset.monthlyRunningCost * 0.8));
    const noReputation = { ...all, company: base.company };
    expect(acceptanceProbability(noReputation, quote, quote, config)).toBeCloseTo(acceptanceProbability(base, quote, quote, config) + 0.03);
  });
});

it("le chien porte le nom choisi et ne se repose qu'une fois par semaine", () => {
  const state = buyFitting(rich(), "dog", config, "Gaufre");
  expect(state.workplace.dog?.name).toBe("Gaufre");
  expect(dogMoment(state)).toBeNull();
  const rested = petDog(state);
  expect(rested.life.energy).toBe(state.life.energy + 3);
  expect(dogMoment(rested)).toMatch(/^Gaufre /);
  expect(petDog(rested)).toBe(rested);
  expect(dogBusyUntil(rested)).toBe("2027-01-11");
  expect(petDog({ ...rested, currentDate: "2027-01-11" }).workplace.dog?.pets).toBe(2);
  expect(petDog(rich()).workplace.dog).toBeNull();
});

it.each(["cleaning", "landscaping", "transport", "construction", "tech"] as const)("%s : deux ans dans des locaux aménagés, comptes justes", (sectorId: SectorId) => {
  const engine = configFor(sectorId);
  const act = (state: GameState): GameState =>
    petDog(state.finances.availableCash < 1_000_000 ? state : fittingTemplates.reduce((current, { id }) => buyFitting(current, id, engine), state));
  const { gap, state } = accountingGap(startGame(sectorId, { seed: 3, legalForm: "srl" }), "2028-12-31", engine, { act });
  expect(state.company.status).toBe("active");
  expect(gap).toBe(0);
  expect(state.workplace.fittings.length).toBeGreaterThan(5);
});

it("ajoute des locaux vides à une partie de la version 0.15.0", () => {
  const { workplace: _workplace, ...game } = playBot(startGame("landscaping", { seed: 1 }), "2027-03-31", config);
  const migrated = migrateSave(JSON.parse(JSON.stringify({ ...createSaveFile(DEFAULT_SETTINGS, null), schemaVersion: 11, game })));
  expect(migrated["schemaVersion"]).toBe(CURRENT_SCHEMA_VERSION);
  expect(migrated["game"]).toEqual({ ...JSON.parse(JSON.stringify(game)), workplace: createWorkplace() });
});
