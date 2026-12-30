import { describe, expect, it } from "vitest";
import { challenges } from "../data/challenges";
import type { GameState } from "../types/game";
import { addDays, addMonths } from "./calendar";
import { challengeOf, challengeView, judgeChallenge, startChallenge } from "./challenges";
import { advanceToNextEvent } from "./fastForward";
import { updateProgress } from "./progress";
import { decodeGame, encodeGame } from "./saveCode";
import { createSaveFile, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { configFor, playBot, startGame } from "./testBot";

const START = "2027-01-04";
const begin = (id: string): { state: GameState; config: ReturnType<typeof configFor> } => {
  const challenge = challengeOf(id);
  if (challenge === undefined) throw new Error(id);
  const config = configFor(challenge.sectorId);
  return { state: startChallenge(challenge, START, 3, config), config };
};
const withReputation = (state: GameState, reputation: number, currentDate = state.currentDate): GameState => ({
  ...state,
  currentDate,
  company: { ...state.company, reputation },
});

describe("défis", () => {
  it.each(challenges.map(({ id }) => id))("%s : le but n'est pas atteint au départ et les délais se suivent", (id) => {
    const { state, config } = begin(id);
    const view = challengeView(state, config);
    expect(view?.result).toBeNull();
    expect(view?.value).toBeLessThan(view?.challenge.target ?? 0);
    expect(judgeChallenge(state, config)).toBe(state);
    const { gold, silver, limit } = view?.challenge.months ?? { gold: 0, silver: 0, limit: 0 };
    expect(gold).toBeLessThan(silver);
    expect(silver).toBeLessThan(limit);
  });

  it("donne moins d'étoiles quand on tarde, puis fige le résultat", () => {
    const { state, config } = begin("reputation");
    const starsAfter = (months: number): number | undefined =>
      judgeChallenge(withReputation(state, 60, addMonths(START, months, 4)), config).progress.challenge?.result?.stars;
    expect([5, 6, 8, 9, 14].map(starsAfter)).toEqual([3, 2, 2, 1, 1]);
    const won = judgeChallenge(withReputation(state, 60), config);
    expect(judgeChallenge(withReputation(won, 10), config).progress.challenge?.result).toEqual({ stars: 3, on: START });
  });

  it("est manqué à la date limite ou à la faillite", () => {
    const { state, config } = begin("reputation");
    expect(judgeChallenge(withReputation(state, 20, addMonths(START, 14, 4)), config).progress.challenge?.result?.stars).toBe(0);
    const bankrupt: GameState = { ...withReputation(state, 90), company: { ...state.company, reputation: 90, status: "bankrupt" } };
    expect(judgeChallenge(bankrupt, config).progress.challenge?.result?.stars).toBe(0);
  });

  it("ne compte ni l'argent apporté, ni les dettes de fournisseurs", () => {
    const { state, config } = begin("legacy");
    const before = challengeView(state, config)?.value ?? 0;
    expect(before).toBeLessThan(state.finances.availableCash / 100 - 7000);
    const { personal } = state.life;
    const richer: GameState = {
      ...state,
      finances: { ...state.finances, availableCash: state.finances.availableCash + 900_000 },
      life: { ...state.life, personal: { ...personal, injected: personal.injected + 900_000 } },
    };
    expect(challengeView(richer, config)?.value).toBe(before);
  });

  it("arrête l'avance rapide quand le défi se termine", () => {
    const { state, config } = begin("reputation");
    const { reason, state: after } = advanceToNextEvent(withReputation(state, 80), 30, config);
    expect(reason).toBe("challenge");
    expect(after.currentDate).toBe(addDays(START, 1));
  });
});

describe("code de partie", () => {
  it("rend exactement la même partie, même recollée avec des retours à la ligne", async () => {
    const config = configFor("cleaning");
    const game = playBot(startGame("cleaning", { seed: 2 }), "2027-09-30", config);
    const code = await encodeGame(game);
    expect(code.length).toBeLessThan(120_000);
    expect(await decodeGame(code.replace(/(.{76})/g, "$1\n"), DEFAULT_SETTINGS)).toEqual(JSON.parse(JSON.stringify(game)));
  });

  it("refuse un code abîmé ou étranger", async () => {
    const code = await encodeGame(startGame("tech", { seed: 2 }));
    for (const broken of ["", "bonjour", code.slice(0, -40), code.replace("PATRON1-", ""), "PATRON1-AAAA"]) {
      await expect(decodeGame(broken, DEFAULT_SETTINGS)).rejects.toThrow();
    }
  });
});

it("ajoute défis et étoiles à une partie de la version 0.10.0", () => {
  const game = updateProgress(startGame("transport", { seed: 1 }), { level: 2 });
  const { projects: _projects, people: _people, clientele: _clientele, workplace: _workplace, ...rest } = game;
  const { challenge: _challenge, ...progress } = game.progress;
  const { challengeStars: _stars, ...settings } = DEFAULT_SETTINGS;
  const old = JSON.parse(JSON.stringify({ schemaVersion: 7, settings, game: { ...rest, progress } })) as unknown;
  const migrated = migrateSave(old);
  const { projects, people, clientele, workplace } = migrated["game"] as GameState;
  expect(migrated).toEqual(JSON.parse(JSON.stringify(createSaveFile(DEFAULT_SETTINGS, { ...game, projects, people, clientele, workplace }))));
});
