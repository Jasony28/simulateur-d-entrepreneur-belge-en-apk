import { describe, expect, it } from "vitest";
import { haggling, progressConfig, talents } from "../data/progress";
import type { GameState } from "../types/game";
import { nextAdvice } from "./advisor";
import { acquireAsset, missingAssets } from "./assets";
import { isMonthEnd } from "./calendar";
import { pursueInvoice } from "./collections";
import { openOpportunities, serviceOf } from "./contracts";
import { advanceToNextEvent } from "./fastForward";
import { argue, callObstacle, closeDeal, hangUp, startCall } from "./haggling";
import { boostFactor, dailyEnergyChange } from "./life";
import { acquirePermit, missingPermits } from "./mechanics";
import { adoptProgress, chooseTalent, experience, leagueTable, levelView, ownRank, updateProgress } from "./progress";
import { acceptanceProbability } from "./quotes";
import { advanceDay } from "./simulation";
import { hireEmployee } from "./staffing";
import type { EngineConfig } from "./state";
import { createSaveFile, CURRENT_SCHEMA_VERSION, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { accountingGap, answerEvents, configFor, playBot, startGame } from "./testBot";

const config = configFor("cleaning");
const start = startGame("cleaning", { seed: 5 });
const withTalent = (state: GameState, id: string): GameState => updateProgress(state, { talentIds: [id] });
const firstQuote = (state: GameState) => {
  const quote = openOpportunities(state)[0];
  if (quote === undefined) throw new Error("aucune demande");
  return quote;
};
const phone = (state: GameState): GameState => startCall(state, firstQuote(state).id, firstQuote(state).vatTreatment, config);
const callOf = ({ progress }: GameState) => {
  if (progress.call === null) throw new Error("aucun appel");
  return progress.call;
};

describe("données de progression", () => {
  it("a des niveaux croissants, assez de talents et des répliques partout", () => {
    const steps = progressConfig.levels.map(({ experience: needed }) => needed);
    expect(steps[0]).toBe(0);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(talents.length).toBeGreaterThanOrEqual(steps.length - 1);
    expect(new Set(talents.map(({ id }) => id)).size).toBe(talents.length);
    for (const { openings, strong, fair, weak, reactions } of haggling.personalities) {
      for (const lines of [openings, strong, fair, weak]) expect(lines.length).toBeGreaterThan(1);
      expect(Object.values(reactions)).toContain("strong");
      expect(Object.values(reactions)).toContain("weak");
    }
  });
});

describe("niveaux et talents", () => {
  const grown = playBot(start, "2027-12-31", config);

  it("monte de niveau en jouant, avec un choix parmi trois talents", () => {
    expect(grown.progress.level).toBeGreaterThan(1);
    expect(grown.progress.pendingTalents).toBe(grown.progress.level);
    expect(grown.progress.offeredTalentIds).toHaveLength(3);
    const { share, experience: earned, nextAt } = levelView(grown);
    expect(share).toBeGreaterThanOrEqual(0);
    expect(share).toBeLessThanOrEqual(1);
    expect(earned).toBe(experience(grown));
    expect(nextAt).toBeGreaterThan(earned);
  });

  it("garde le talent choisi, refuse un talent non proposé et ne propose jamais deux fois le même", () => {
    expect(chooseTalent(grown, "inconnu")).toBe(grown);
    let state = grown;
    while (state.progress.offeredTalentIds.length > 0) state = chooseTalent(state, state.progress.offeredTalentIds[0] ?? "");
    expect(state.progress.pendingTalents).toBe(0);
    expect(state.progress.talentIds).toHaveLength(grown.progress.pendingTalents);
    expect(new Set(state.progress.talentIds).size).toBe(state.progress.talentIds.length);
  });

  it("applique chaque effet", () => {
    const quote = firstQuote(start);
    expect(acceptanceProbability(withTalent(start, "negotiator"), quote, quote, config)).toBeCloseTo(
      Math.min(0.98, acceptanceProbability(start, quote, quote, config) + 0.05),
    );
    expect(boostFactor(withTalent(start, "network"), "demand")).toBeCloseTo(1.12);
    expect(boostFactor(withTalent(start, "organised"), "productivity")).toBeCloseTo(1.04);
    expect(boostFactor(withTalent(start, "prevention"), "sickness")).toBeCloseTo(0.8);
    expect(dailyEnergyChange(withTalent(start, "endurance"), 0.5, false, config)).toBeGreaterThan(dailyEnergyChange(start, 0.5, false, config));
    const play = (id: string): GameState => playBot(withTalent(start, id), "2027-03-31", config);
    expect(play("local_figure").company.reputation).toBeGreaterThan(playBot(start, "2027-03-31", config).company.reputation);
    expect(play("address_book").quotes.length).toBeGreaterThan(playBot(start, "2027-03-31", config).quotes.length);
    expect(callOf(phone(withTalent(start, "haggler"))).patience).toBe(haggling.patience + 1);
  });
});

describe("classement et bulletin", () => {
  it("part de la dernière place et grimpe avec le chiffre d'affaires", () => {
    expect(ownRank(start)).toBe(leagueTable(start).length);
    const later = playBot(start, "2028-06-30", config);
    expect(ownRank(later)).toBeLessThan(ownRank(start));
    expect(leagueTable(later).map(({ rank }) => rank)).toEqual(leagueTable(later).map((_, index) => index + 1));
  });

  it("publie un bulletin par mois, fidèle aux comptes", () => {
    let count = 0;
    let last = start.progress.bulletin;
    playBot(start, "2027-06-30", config, {
      onDay: (state) => {
        if (state.progress.bulletin === last) return;
        last = state.progress.bulletin;
        count += 1;
        expect(isMonthEnd(state.currentDate)).toBe(true);
        expect(last?.revenue).toBe(state.monthlyMetrics.at(-1)?.invoicedRevenue);
        expect(last?.result).toBe(state.monthlyMetrics.at(-1)?.operatingResult);
        expect(last?.comment).not.toBe("");
      },
    });
    expect(count).toBe(6);
  });

  it("arrête l'avance rapide sur le bulletin", () => {
    let state = start;
    const reasons = new Set<string>();
    for (let index = 0; index < 12; index += 1) {
      const result = advanceToNextEvent(answerEvents(state, config), 30, config);
      state = result.state;
      reasons.add(result.reason);
    }
    expect(reasons).toContain("month_end");
  });
});

describe("négociation au téléphone", () => {
  it("ouvre un seul appel par demande et coûte de l'énergie", () => {
    const called = phone(start);
    expect(called.life.energy).toBe(start.life.energy - haggling.energyCost);
    expect(callOf(called).ceiling).toBeGreaterThanOrEqual(callOf(called).offer);
    const over = hangUp(called);
    expect(callObstacle(over, firstQuote(over), config)).toBe("called");
    expect(phone(over)).toBe(over);
    const tired = { ...start, life: { ...start.life, energy: 5 } };
    expect(callObstacle(tired, firstQuote(tired), config)).toBe("energy");
  });

  it("récompense le bon argument, punit le mauvais et ne dépasse jamais le plafond", () => {
    for (const personality of haggling.personalities) {
      const called = phone(start);
      const base = { ...callOf(called), personalityId: personality.id, ceiling: callOf(called).offer + 20_000 };
      const state = updateProgress(called, { call: base });
      for (const { id } of haggling.arguments) {
        const reaction = personality.reactions[id];
        const next = callOf(argue(state, id));
        expect(next.patience).toBe(base.patience - haggling.patienceCost[reaction]);
        expect(next.offer > base.offer).toBe(reaction !== "weak");
        expect(next.offer).toBeLessThanOrEqual(base.ceiling);
        // Répéter le même argument lasse toujours.
        const repeated = callOf(argue(updateProgress(state, { call: { ...base, usedArgumentIds: [id] } }), id));
        expect(repeated.offer).toBe(base.offer);
      }
    }
  });

  it("perd la demande quand le client raccroche, et la signe au prix obtenu sinon", () => {
    const called = phone(start);
    const impatient = updateProgress(called, { call: { ...callOf(called), personalityId: "hurried", patience: 1 } });
    const lost = argue(impatient, "chat");
    expect(callOf(lost).status).toBe("lost");
    expect(lost.quotes.find(({ id }) => id === callOf(lost).quoteId)?.status).toBe("rejected");
    expect(closeDeal(lost, config)).toBe(lost);
    const final = argue(impatient, "silence");
    expect(callOf(final).status).toBe("final");
    expect(argue(final, "quality")).toBe(final);
    const signed = closeDeal(final, config);
    expect(callOf(signed).status).toBe("signed");
    expect(signed.contracts.at(-1)?.netPrice).toBe(callOf(final).offer);
    expect(closeDeal(signed, config)).toBe(signed);
  });

  it("garde une comptabilité juste avec appels et talents", () => {
    const { gap, state: played } = accountingGap(startGame("cleaning", { seed: 3, legalForm: "srl" }), "2028-06-30", config, {
      act: (state) => {
        const offered = state.progress.offeredTalentIds[0];
        const ready = offered === undefined ? state : chooseTalent(state, offered);
        const quote = openOpportunities(ready).find((item) => callObstacle(ready, item, config) === null);
        if (quote === undefined || ready.life.energy < 50 || ready.contracts.length > 8) return ready;
        return hangUp(closeDeal(argue(startCall(ready, quote.id, quote.vatTreatment, config), "quality"), config));
      },
    });
    expect(gap).toBe(0);
    expect(played.progress.talentIds.length).toBeGreaterThan(1);
  });
});

describe("conseil du moment", () => {
  it("envoie d'abord vers les demandes, puis vers les décisions en attente", () => {
    expect(nextAdvice(start, config)).toMatchObject({ id: "quote", target: "contracts" });
    const advised = new Set<string>();
    playBot(start, "2027-12-31", config, { onDay: (state) => advised.add(nextAdvice(state, config)?.id ?? "") });
    expect(advised.size).toBeGreaterThan(3);
  });
});

/** Joueur docile : fait exactement ce que dit la carte « à faire maintenant ». */
function followAdvice(initial: GameState, until: string, engine: EngineConfig): GameState {
  const { jointCommittee, assets } = engine.sector;
  const act = (state: GameState): GameState => {
    const advice = nextAdvice(state, engine);
    const drafts = openOpportunities(state).filter(({ status }) => status === "draft");
    switch (advice?.id) {
      case "decide":
        return answerEvents(state, engine);
      case "talent":
        return chooseTalent(state, state.progress.offeredTalentIds[0] ?? "");
      case "late":
        return state.invoices.filter(({ status }) => status === "overdue").reduce((next, { id }) => pursueInvoice(next, id, engine), state);
      case "quote": {
        const quote = drafts.find((item) => callObstacle(state, item, engine) === null);
        return quote === undefined ? state : hangUp(closeDeal(argue(startCall(state, quote.id, quote.vatTreatment, engine), "figures"), engine));
      }
      case "equip": {
        const service = drafts.map((quote) => serviceOf(quote.serviceTemplateId, engine)).find((item) => item?.id === advice.serviceId);
        if (service === undefined) return state;
        const allowed = missingPermits(state, service, engine).reduce((next, { id }) => acquirePermit(next, id, engine), state);
        return missingAssets(allowed, service, engine).reduce((next, { id }) => acquireAsset(next, id, "leased", engine), allowed);
      }
      case "vehicle":
        return acquireAsset(state, assets.find(({ kind, allowsSeveral }) => kind === "vehicle" && allowsSeveral)?.id ?? "", "leased", engine);
      case "hire": {
        const workShare = jointCommittee.code === "121" ? 0.5 : 1;
        return hireEmployee(state, { wageCategoryCode: jointCommittee.wageCategories[0]?.code ?? "", workShare, fileDimona: true }, engine);
      }
      default:
        return state;
    }
  };
  let state = initial;
  while (state.currentDate < until && state.company.status !== "bankrupt") state = advanceDay(act(act(act(state))), engine);
  return state;
}

describe("suivre le conseil", () => {
  it.each(["cleaning", "landscaping", "transport", "construction", "tech"] as const)("fait survivre et grandir une entreprise de %s", (sectorId) => {
    const engine = configFor(sectorId);
    const played = followAdvice(startGame(sectorId, { seed: 1 }), "2028-06-30", engine);
    expect(played.company.status).toBe("active");
    expect(played.employees.length).toBeGreaterThan(0);
  });
});

describe("migration", () => {
  it("donne une progression à une partie de la version 0.8.0", () => {
    const played = playBot(start, "2027-12-31", config);
    const { progress: _progress, projects: _projects, people: _people, clientele: _clientele, workplace: _workplace, ...game } = played;
    const old = JSON.parse(JSON.stringify({ ...createSaveFile(DEFAULT_SETTINGS, null), schemaVersion: 6, game })) as unknown;
    const migrated = migrateSave(old);
    expect(migrated["schemaVersion"]).toBe(CURRENT_SCHEMA_VERSION);
    const adopted = migrated["game"] as GameState;
    expect(adopted).toEqual({ ...adoptProgress(played), projects: adopted.projects, people: adopted.people, clientele: adopted.clientele, workplace: adopted.workplace });
    expect(adopted.progress.pendingTalents).toBeLessThanOrEqual(3);
    expect(adopted.finances).toEqual(played.finances);
  });
});
