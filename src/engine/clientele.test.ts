import { describe, expect, it } from "vitest";
import type { ClientContract, GameState, SectorId } from "../types/game";
import type { Review } from "../types/clientele";
import { adTemplates, advertisingDemand, advertisingTrust, averageRating, ratingDemand, runAds, startAd, stopAd } from "./advertising";
import { addDays } from "./calendar";
import { callCustomer, canCall, happyContacts, openComplaints, replyToReview, runClientele } from "./clientele";
import { acceptanceProbability, isLoyalCustomer } from "./quotes";
import { createSaveFile, CURRENT_SCHEMA_VERSION, DEFAULT_SETTINGS, migrateSave } from "./storage";
import { accountingGap, configFor, playBot, startGame } from "./testBot";

const config = configFor("landscaping");
const start = (): GameState => {
  const state = startGame("landscaping", { seed: 1 });
  return { ...state, finances: { ...state.finances, bankBalance: 3_000_000 } };
};
const review = (stars: number, changes: Partial<Review> = {}): Review => ({
  id: `review-${stars}`, customerName: "Mme Test", on: "2027-01-04", stars, text: "…", price: 200_000, reply: null, ...changes,
});
const withReviews = (...reviews: readonly Review[]): GameState => {
  const state = start();
  return { ...state, clientele: { ...state.clientele, reviews } };
};
const played = playBot(startGame("landscaping", { seed: 1 }), "2027-09-30", config);

describe("publicité", () => {
  it("ne change rien sans action du joueur, puis ajoute chaque effet", () => {
    expect(advertisingDemand(played)).toBe(1);
    const flyers = startAd(start(), "flyers", config);
    expect(advertisingDemand(flyers)).toBeCloseTo(1.2);
    expect(startAd(flyers, "flyers", config)).toBe(flyers);
    expect(advertisingDemand(startAd(flyers, "website", config))).toBeCloseTo(1.27);
    expect(advertisingTrust(flyers)).toBe(0);
    expect(advertisingTrust(startAd(flyers, "website", config))).toBeCloseTo(0.03);
    const sponsor = startAd(start(), "sponsoring", config);
    expect(sponsor.company.reputation).toBe(start().company.reputation + 3);
  });

  it("une campagne se termine, un abonnement se paie en fin de mois et s'arrête", () => {
    const flyers = startAd(start(), "flyers", config);
    expect(runAds({ ...flyers, currentDate: "2027-02-04" }, config).clientele.ads).toHaveLength(0);
    const online = startAd(start(), "online_ads", config);
    const billed = runAds({ ...online, currentDate: "2027-01-31" }, config);
    expect(billed.liabilities.length).toBe(online.liabilities.length + 1);
    expect(stopAd(online, "online_ads").clientele.ads).toHaveLength(0);
  });

  it("demande un véhicule pour le lettrage, et de l'argent pour tout", () => {
    const state = start();
    const walker = { ...state, assets: [] };
    expect(startAd(walker, "lettering", config)).toBe(walker);
    const poor = { ...state, finances: { ...state.finances, bankBalance: 0, overdraftLimit: 0 } };
    for (const { id } of adTemplates) expect(startAd(poor, id, config)).toBe(poor);
  });
});

describe("avis", () => {
  it("les clients servis en laissent, une seule fois, et l'entreprise se souvient d'eux", () => {
    expect(played.clientele.reviews.length).toBeGreaterThan(2);
    expect(new Set(played.clientele.reviews.map(({ id }) => id)).size).toBe(played.clientele.reviews.length);
    for (const { stars, text } of played.clientele.reviews) {
      expect(stars >= 1 && stars <= 5).toBe(true);
      expect(text).not.toBe("");
    }
    const names = played.clientele.contacts.map(({ customer }) => customer.name);
    expect(names.length).toBeGreaterThan(2);
    expect(new Set(names).size).toBe(names.length);
    expect(runClientele(played, config).clientele.reviews).toEqual(played.clientele.reviews);
  });

  it("un travail en retard est moins bien noté", () => {
    const average = (endsOn: string): number => {
      const template = played.contracts[0];
      if (template === undefined) throw new Error("aucun contrat");
      const contracts = Array.from({ length: 24 }, (_, index): ClientContract => ({ ...template, id: `c-${index}`, status: "completed", billing: "one_off", endsOn, reworkHours: 0, priceRatio: 1 }));
      const { contacts, reviews } = runClientele({ ...played, contracts, clientele: { ...played.clientele, reviews: [], contacts: [], judgedIds: [] } }, config).clientele;
      expect(contacts).toHaveLength(1);
      return reviews.reduce((total, { stars }) => total + stars, 0) / reviews.length;
    };
    expect(average("2027-12-31")).toBeGreaterThan(average("2027-08-01") + 1);
  });

  it("comptent pour les demandes seulement avec un site", () => {
    const bad = withReviews(review(1), review(2), review(2));
    expect(averageRating(bad)).toBeCloseTo(5 / 3);
    expect(ratingDemand(bad)).toBe(0);
    expect(ratingDemand(startAd(bad, "website", config))).toBeCloseTo(-0.233, 2);
    expect(ratingDemand(startAd(withReviews(review(5), review(5), review(5)), "website", config))).toBeCloseTo(0.1);
  });

  it("une seule réponse : geste payé, tact ou ironie", () => {
    const state = withReviews(review(2), review(5));
    expect(openComplaints(state)).toHaveLength(1);
    expect(replyToReview(state, "review-5", "tact", config)).toBe(state);
    const gesture = replyToReview(state, "review-2", "gesture", config);
    expect(gesture.clientele.reviews[0]?.stars).toBe(4);
    expect(gesture.liabilities.at(-1)?.amount).toBe(10_000);
    expect(replyToReview(gesture, "review-2", "irony", config)).toBe(gesture);
    const reputations = new Set<number>();
    const stars = new Set<number | undefined>();
    for (let seed = 1; seed <= 30; seed += 1) {
      const seeded = { ...state, clientele: { ...state.clientele, rngState: seed } };
      reputations.add(replyToReview(seeded, "review-2", "irony", config).company.reputation - state.company.reputation);
      stars.add(replyToReview(seeded, "review-2", "tact", config).clientele.reviews[0]?.stars);
    }
    expect([...reputations].sort((a, b) => a - b)).toEqual([-3, 3]);
    expect([...stars].sort()).toEqual([2, 3]);
  });
});

describe("anciens clients", () => {
  it("un client servi à nouveau ne repart pas de zéro", () => {
    const [contact] = played.clientele.contacts;
    const [contract] = played.contracts;
    if (contact === undefined || contract === undefined) throw new Error("aucun client connu");
    const again: ClientContract = { ...contract, id: "c-again", customerId: contact.customer.id, status: "completed" };
    const next = runClientele({ ...played, currentDate: "2027-12-15", contracts: [again], customers: [contact.customer] }, config);
    expect(next.clientele.contacts.find(({ customer }) => customer.name === contact.customer.name)?.servedOn).toBe(contact.servedOn);
  });

  it.each(["cleaning", "landscaping", "transport", "construction", "tech"] as const)("%s : un client content rappelé redemande un prix sous son nom", (sectorId: SectorId) => {
    const engine = configFor(sectorId);
    const game = playBot(startGame(sectorId, { seed: 1 }), "2027-10-31", engine);
    const later = { ...game, currentDate: addDays(game.currentDate, 40), life: { ...game.life, energy: 80 } };
    const contact = happyContacts(later).find((item) => canCall(later, item));
    if (contact === undefined) throw new Error("aucun client content");
    const { id, name } = contact.customer;
    let isBack = false;
    for (let seed = 1; seed <= 20; seed += 1) {
      const next = callCustomer({ ...later, clientele: { ...later.clientele, rngState: seed } }, id, engine);
      expect(callCustomer(next, id, engine)).toBe(next);
      if (next.clientele.lastCall?.isInterested !== true) continue;
      isBack = true;
      const quote = next.quotes.at(-1);
      if (quote === undefined) throw new Error("aucune demande");
      expect(quote.customerId).toBe(id);
      expect(next.customers.filter((customer) => customer.id === id).map((customer) => customer.name)).toEqual([name]);
      expect(isLoyalCustomer(next, id)).toBe(true);
      const stranger = { ...next, clientele: { ...next.clientele, contacts: [] } };
      expect(acceptanceProbability(next, quote, quote, engine)).toBeGreaterThan(acceptanceProbability(stranger, quote, quote, engine));
    }
    expect(isBack).toBe(true);
  });
});

it.each(["cleaning", "landscaping", "transport", "construction", "tech"] as const)("%s : deux ans de publicité, de réponses et de rappels, comptes justes", (sectorId: SectorId) => {
  const engine = configFor(sectorId);
  const act = (state: GameState): GameState => {
    if (state.finances.availableCash < 1_500_000) return state;
    let next = adTemplates.reduce((current, { id }) => startAd(current, id, engine), state);
    for (const { id } of openComplaints(next)) next = replyToReview(next, id, "gesture", engine);
    for (const contact of happyContacts(next)) if (next.life.energy > 60) next = callCustomer(next, contact.customer.id, engine);
    return next;
  };
  const { gap, state } = accountingGap(startGame(sectorId, { seed: 3, legalForm: "srl" }), "2028-12-31", engine, { act });
  expect(state.company.status).toBe("active");
  expect(gap).toBe(0);
  expect(state.clientele.comebacks).toBeGreaterThan(0);
});

it("ajoute la clientèle à une partie de la version 0.14.0, sans avis pour le passé", () => {
  const { clientele: _clientele, ...game } = played;
  const migrated = migrateSave(JSON.parse(JSON.stringify({ ...createSaveFile(DEFAULT_SETTINGS, null), schemaVersion: 10, game })));
  expect(migrated["schemaVersion"]).toBe(CURRENT_SCHEMA_VERSION);
  const adopted = migrated["game"] as GameState;
  expect(adopted.clientele).toMatchObject({ ads: [], reviews: [], contacts: [] });
  expect(runClientele(adopted, config).clientele.reviews.every(({ stars }) => stars > 0)).toBe(true);
});
