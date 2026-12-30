import { describe, expect, it } from "vitest";
import type { GameState, SectorId } from "../types/game";
import type { Candidate } from "../types/people";
import { acquireAsset } from "./assets";
import { addDays } from "./calendar";
import { workload } from "./contracts";
import { resolveEvent } from "./events";
import { advanceToNextEvent } from "./fastForward";
import { toCents } from "./money";
import { careFor, careObstacle, hireCandidate, interviewCandidate, lowerOffer, MAXIMUM_SKILL, negotiateWage, runPeople, startSearch, vehicleShortage, wageGap } from "./people";
import { advanceDays } from "./simulation";
import { hireEmployee, isAtWork } from "./staffing";
import { createSaveFile, CURRENT_SCHEMA_VERSION, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { personalProductivity } from "./team";
import { accountingGap, answerEvents, configFor, playBot, startGame } from "./testBot";
import { reviewedYears, yearReview } from "./yearReview";

const config = configFor("landscaping");
const job = { wageCategoryCode: "3", workShare: 1 };
const rich = (state: GameState): GameState => ({ ...state, finances: { ...state.finances, bankBalance: 5_000_000 } });
const start = (seed = 1): GameState => rich(startGame("landscaping", { seed }));
const withCandidates = (seed = 1): GameState => {
  const searching = startSearch(start(seed), { ...job, channel: "agency" }, config);
  return runPeople({ ...searching, currentDate: addDays(searching.currentDate, 2) }, config);
};
const patch = (state: GameState, changes: Partial<Candidate>): GameState => ({
  ...state,
  people: { ...state.people, candidates: state.people.candidates.map((candidate) => ({ ...candidate, ...changes })) },
});
const firstOf = (state: GameState): Candidate => {
  const [candidate] = state.people.candidates;
  if (candidate === undefined) throw new Error("aucun candidat");
  return candidate;
};
const withWorker = (skill = 50): GameState => {
  const next = advanceDays(hireEmployee(start(), { ...job, fileDimona: true }, config), 3, config).state;
  return { ...next, employees: next.employees.map((employee) => ({ ...employee, skill })) };
};
const workerOf = (state: GameState) => {
  const [worker] = state.employees;
  if (worker === undefined) throw new Error("personne");
  return worker;
};

describe("recrutement", () => {
  it("attend les réponses, puis présente des candidats différents, payés au moins au barème", () => {
    const searching = startSearch(start(), { ...job, channel: "public" }, config);
    expect(searching.finances.bankBalance).toBe(5_000_000);
    expect(startSearch(searching, { ...job, channel: "agency" }, config)).toBe(searching);
    expect(advanceDays(searching, 4, config).state.people.candidates).toHaveLength(0);
    // Une décision peut arrêter l'avance plus tôt : on reprend jusqu'aux candidats.
    let waiting = { state: searching, reason: "" as string };
    for (let turn = 0; turn < 10 && waiting.reason !== "candidates"; turn += 1) waiting = advanceToNextEvent(answerEvents(waiting.state, config), 5, config);
    expect(waiting.state.people.candidates).toHaveLength(3);
    for (let seed = 1; seed <= 20; seed += 1) {
      const { candidates } = withCandidates(seed).people;
      expect(candidates).toHaveLength(4);
      expect(new Set(candidates.map(({ name }) => name)).size).toBe(4);
      for (const { askedRate } of candidates) expect(askedRate).toBeGreaterThanOrEqual(toCents(18.8));
    }
  });

  it("les laisse partir après deux semaines, et facture le bureau de sélection", () => {
    const state = withCandidates();
    expect(state.liabilities.some(({ label }) => label === "Bureau de sélection")).toBe(true);
    const later = runPeople({ ...state, currentDate: addDays(state.currentDate, 15) }, config);
    expect(later.people.candidates).toHaveLength(0);
  });

  it("l'entretien coûte de l'énergie, une seule fois", () => {
    const state = withCandidates();
    const { id } = firstOf(state);
    const seen = interviewCandidate(state, id);
    expect(seen.life.energy).toBeCloseTo(state.life.energy - 4);
    expect(firstOf(seen).isInterviewed).toBe(true);
    expect(interviewCandidate(seen, id)).toBe(seen);
  });

  it("négocie une seule fois : accepté, refusé ou parti, jamais sous le barème", () => {
    const outcomes = new Set<string>();
    for (let seed = 1; seed <= 60; seed += 1) {
      const state = patch(withCandidates(seed), { askedRate: 2_200, eagerness: "medium" });
      const { id } = firstOf(state);
      const next = negotiateWage(state, id, config);
      const after = next.people.candidates.find((candidate) => candidate.id === id);
      outcomes.add(after === undefined ? "parti" : after.askedRate < 2_200 ? "accepté" : "refusé");
      if (after !== undefined) expect(negotiateWage(next, id, config)).toBe(next);
    }
    expect([...outcomes].sort()).toEqual(["accepté", "parti", "refusé"]);
    const floor = patch(withCandidates(), { askedRate: toCents(18.8) });
    expect(lowerOffer(floor, firstOf(floor), config)).toBeNull();
  });

  it("engage la personne choisie, avec son métier et son salaire", () => {
    const state = withCandidates();
    const { id, name, skill, traits, askedRate } = firstOf(state);
    const hired = hireCandidate(state, id, true, config);
    expect(workerOf(hired)).toMatchObject({ name, skill, traits, grossRate: askedRate, dimonaFiledOn: state.currentDate });
    expect(hired.people.candidates).toHaveLength(3);
    expect(hired.rngState).toBe(state.rngState);
  });
});

describe("prendre soin de l'équipe", () => {
  it("un métier de 50 ne change rien, un métier plus élevé rend plus", () => {
    const base = workerOf(withWorker());
    expect(personalProductivity({ ...base, traits: [], morale: 62 })).toBe(1);
    expect(personalProductivity({ ...base, traits: [], morale: 62, skill: 75 })).toBeCloseTo(1.1);
  });

  it("une formation absente deux jours, payée, fait monter le métier après coup", () => {
    const state = withWorker();
    const { id } = workerOf(state);
    const sent = careFor(state, "course", id, config);
    expect(workerOf(sent).skill).toBe(50);
    expect(careObstacle(sent, "course", id, config)?.kind).toBe("wait");
    const { absence } = workerOf(sent);
    expect(absence?.kind).toBe("training");
    expect(isAtWork(workerOf(sent), absence?.from ?? "")).toBe(false);
    const back = runPeople({ ...sent, currentDate: addDays(absence?.until ?? "", 1) }, config);
    expect(workerOf(back).skill).toBe(58);
    expect(back.people.courses).toHaveLength(0);
    const expert = withWorker(MAXIMUM_SKILL);
    expect(careObstacle(expert, "course", id, config)?.kind).toBe("mastered");
  });

  it("café, repas et augmentation : effet immédiat, puis un délai", () => {
    const state = withWorker();
    const worker = workerOf(state);
    const coffee = careFor(state, "coffee", worker.id, config);
    expect(workerOf(coffee).morale).toBeCloseTo(worker.morale + 6);
    expect(careFor(coffee, "coffee", worker.id, config)).toBe(coffee);
    const raised = careFor(state, "raise", worker.id, config);
    expect(workerOf(raised).grossRate).toBe(Math.round(worker.grossRate * 1.03));
    const meal = careFor(state, "outing", null, config);
    expect(meal.liabilities.at(-1)).toMatchObject({ label: "Repas d'équipe", amount: toCents(96) });
    expect(careFor(start(), "outing", null, config).people.caredOn).toEqual({});
  });

  it("une personne qui a progressé finit par demander son dû ; une personne ordinaire jamais", () => {
    const asked = (skill: number): GameState | undefined => {
      const state = withWorker(skill);
      const old = { ...state, employees: state.employees.map((employee) => ({ ...employee, startsOn: "2026-01-05" })) };
      for (let seed = 1; seed <= 40; seed += 1) {
        const next = runPeople({ ...old, currentDate: "2027-06-30", people: { ...old.people, rngState: seed } }, config);
        if (next.events.some(({ title }) => title === "Vous avez cinq minutes ?")) return next;
      }
      return undefined;
    };
    expect(asked(50)).toBeUndefined();
    const state = asked(80);
    if (state === undefined) throw new Error("aucune demande");
    expect(wageGap(state, workerOf(state), config)).toBeGreaterThan(0.05);
    const paid = resolveEvent(state, state.events.at(-1)?.id ?? "", "pay", config);
    expect(wageGap(paid, workerOf(paid), config)).toBeLessThan(0.01);
  });

  it.each(["cleaning", "landscaping", "transport", "construction", "tech"] as const)("%s : deux ans d'équipe choisie et soignée, comptes justes", (sectorId: SectorId) => {
    const engine = configFor(sectorId);
    const isBusy = (state: GameState): boolean => {
      const { weeklyCapacityHours, weeklyCommittedHours } = workload(state, engine);
      return weeklyCommittedHours > weeklyCapacityHours * 0.9;
    };
    const act = (state: GameState): GameState => {
      let next = state;
      if (vehicleShortage(next, engine) !== null && isBusy(next) && next.finances.availableCash > 1_500_000) next = acquireAsset(next, "small_van", "leased", engine);
      if (next.finances.availableCash > 2_000_000 && vehicleShortage(next, engine) === null && isBusy(next) && next.employees.length < 6 && next.people.candidates.length === 0) {
        next = startSearch(next, { wageCategoryCode: engine.sector.jointCommittee.wageCategories[0]?.code ?? "", workShare: 1, channel: "agency" }, engine);
      }
      const [best] = [...next.people.candidates].sort((a, b) => b.skill - a.skill);
      if (best !== undefined && next.employees.length < 6) next = hireCandidate(negotiateWage(next, best.id, engine), best.id, true, engine);
      if (next.finances.availableCash < 1_500_000) return next;
      next = careFor(next, "outing", null, engine);
      for (const { id } of next.employees) for (const care of ["coffee", "course"] as const) next = careFor(next, care, id, engine);
      return next;
    };
    const { gap, state } = accountingGap(startGame(sectorId, { seed: 3, legalForm: "srl" }), "2028-12-31", engine, { act });
    expect(state.company.status).toBe("active");
    expect(gap).toBe(0);
    expect(state.employees.some(({ skill }) => skill !== 50)).toBe(true);
  });
});

describe("bilan de l'année", () => {
  it("résume chaque année close, et rien avant", () => {
    const early = playBot(startGame("landscaping", { seed: 1 }), "2027-06-30", config);
    expect(reviewedYears(early)).toEqual([]);
    expect(yearReview(early, 2027)).toBeNull();
    const state = playBot(early, "2028-12-31", config);
    expect(reviewedYears(state)).toEqual([2028, 2027]);
    const review = yearReview(state, 2028);
    expect(review?.months).toHaveLength(12);
    expect(review?.revenue).toBe(state.monthlyMetrics.slice(-12).reduce((total, { invoicedRevenue }) => total + invoicedRevenue, 0));
    expect(review?.previousRevenue).toBe(yearReview(state, 2027)?.revenue);
    expect(review?.topCustomer?.revenue).toBeGreaterThan(0);
    expect(yearReview(state, 2027)?.topCustomer).toBeNull();
  });
});

it("ajoute l'équipe à une partie de la version 0.13.0", () => {
  const { people: _people, ...game } = start();
  const migrated = migrateSave(JSON.parse(JSON.stringify({ ...createSaveFile(DEFAULT_SETTINGS, null), schemaVersion: 9, game })));
  expect(migrated["schemaVersion"]).toBe(CURRENT_SCHEMA_VERSION);
  expect((migrated["game"] as GameState).people).toMatchObject({ search: null, candidates: [], courses: [], caredOn: {} });
});
