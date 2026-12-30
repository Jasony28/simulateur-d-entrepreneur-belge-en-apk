/// <reference types="vite/client" />
/** Étape 6 : montants proportionnels, rythme des alertes, équilibre des secteurs, graphiques et fichiers audio. */
import { describe, expect, it } from "vitest";
import ratesPage from "../../TAUX_A_VERIFIER.md?raw";
import audioPage from "../../AUDIO_SETUP.md?raw";
import { sfxManifest, voiceManifest } from "../data/audioManifest";
import { belgianLaw as law } from "../data/laws";
import { sectors } from "../data/sectors";
import type { ClientContract, GameState, Invoice, MonthlyMetrics, SectorId } from "../types/game";
import { acquireAsset } from "./assets";
import { checkAudioFiles, isMp3 } from "./audioCheck";
import { axisTicks, chartMonths } from "./charts";
import { openOpportunities } from "./contracts";
import { raiseTemplateEvent } from "./eventTemplates";
import { resolveEvent } from "./events";
import { winterCushion } from "./forecast";
import { acquisitionCostOf, churnRate, mechanicOf } from "./mechanics";
import { sumCents, toCents } from "./money";
import { contractLostSeverity, counterOfferSeverity, formalNoticeSeverity, isAwaitingAnswer, isHazardPostponed, isInCrisis } from "./pacing";
import { acceptCustomerOffer } from "./quotes";
import { choiceCost } from "./scaling";
import { advanceDay, isBlocked } from "./simulation";
import { addLiability, raiseEvent } from "./state";
import { configFor, playBot, playCareless, startGame } from "./testBot";
import { voicemailFor } from "./voicemail";

const ALL_IDS: readonly SectorId[] = ["cleaning", "landscaping", "transport", "construction", "tech"];

const month = (changes: Partial<MonthlyMetrics>): MonthlyMetrics => ({
  month: "2027-01", invoicedRevenue: 0, cashIn: 0, collectedRevenue: 0, cashOut: 0, closingBankBalance: 0,
  closingTaxReserve: 0, closingAvailableCash: 0, receivables: 0, overdueReceivables: 0, headcount: 0,
  operatingResult: 0, netResult: 0, ...changes,
});

const withRevenue = (state: GameState, euros: number): GameState => ({
  ...state,
  monthlyMetrics: [month({ invoicedRevenue: toCents(euros) })],
});

describe("coût des pannes et des litiges", () => {
  const breakdown = (assetId: string): number => {
    const config = configFor("transport");
    const start = startGame("transport", { seed: 1 });
    const rich = { ...start, finances: { ...start.finances, bankBalance: 50_000_000 } };
    const state = acquireAsset(rich, assetId, "owned", config);
    const target = state.assets.at(-1)?.id ?? "";
    const raised = raiseTemplateEvent(state, "major_breakdown", target, "Véhicule", config);
    const event = raised.events.at(-1);
    const choice = event?.choices[0];
    if (event === undefined || choice === undefined) throw new Error("Panne sans choix");
    const shown = choiceCost(raised, choice, target, config);
    const paid = resolveEvent(raised, event.id, choice.id, config).liabilities.at(-1)?.amount ?? 0;
    // Le montant affiché est celui qui est facturé, TVA en plus.
    expect(paid).toBe(Math.round(shown * 1.21));
    return shown;
  };

  it("suit la valeur du véhicule, entre un minimum et un maximum", () => {
    expect(breakdown("small_van")).toBe(toCents(1_080));
    expect(breakdown("truck_12t")).toBe(toCents(6_500));
  });

  it("suit la facture contestée et le chiffre d'affaires", () => {
    const config = configFor("tech");
    const start = startGame("tech", { seed: 1 });
    const invoice = (id: string, netAmount: number): Invoice => ({
      id, number: id, customerId: start.customers[0]?.id ?? "", contractId: null, status: "open", issuedOn: start.currentDate,
      dueOn: start.currentDate, netAmount, vatTreatment: "standard_21", vatAmount: 0, expectedPaymentOn: null, paidOn: null,
      remindersSent: 0, lastReminderOn: null, adjustment: 0, sentViaPeppol: true,
    });
    const state = { ...start, invoices: [invoice("small", toCents(500)), invoice("large", toCents(20_000))] };
    const redo = config.sector.events.find(({ id }) => id === "quality_dispute")?.choices[0];
    const expert = config.sector.events.find(({ id }) => id === "outage")?.choices[0];
    if (redo === undefined || expert === undefined) throw new Error("Choix introuvable");
    expect(choiceCost(state, redo, "small", config)).toBe(toCents(80));
    expect(choiceCost(state, redo, "large", config)).toBe(toCents(3_000));
    expect(choiceCost(withRevenue(state, 2_000), expert, null, config)).toBe(toCents(180));
    expect(choiceCost(withRevenue(state, 40_000), expert, null, config)).toBe(toCents(1_400));
  });

  it("ne laisse aucun montant fixe dans les secteurs", () => {
    for (const { events } of Object.values(sectors)) {
      for (const effect of events.flatMap(({ onRaise, choices }) => [...onRaise, ...choices.flatMap((choice) => choice.effects)])) {
        if (effect.kind !== "cost" && effect.kind !== "liability") continue;
        expect(effect.amount.share).toBeGreaterThan(0);
        expect(effect.amount.max).toBeGreaterThan(effect.amount.min);
      }
    }
  });
});

describe("rythme des alertes", () => {
  const calm = startGame("cleaning", { seed: 3 });
  const crisis = { ...calm, finances: { ...calm.finances, bankBalance: -100_000 } };
  const raised = (state: GameState, kind: "quote_counter_offer" | "formal_notice" | "contract_lost", daysAgo: number): GameState => {
    const event = raiseEvent(state, { kind, severity: "critical", title: "", body: "", relatedEntityId: null });
    const raisedOn = new Date(Date.parse(state.currentDate) - daysAgo * 86_400_000).toISOString().slice(0, 10);
    return { ...event, events: event.events.map((item) => ({ ...item, raisedOn })) };
  };

  it("espace les contre-offres et les pertes de contrats, davantage pendant une crise", () => {
    expect(isInCrisis(calm)).toBe(false);
    expect(isInCrisis(crisis)).toBe(true);
    for (const [severity, kind] of [[counterOfferSeverity, "quote_counter_offer"], [contractLostSeverity, "contract_lost"]] as const) {
      expect(severity(calm)).toBe("critical");
      expect(severity(raised(calm, kind, 3))).toBe("warning");
      expect(severity(raised(calm, kind, 10))).toBe("critical");
      expect(severity(raised(crisis, kind, 10))).toBe("warning");
    }
  });

  it("n'espace jamais une mise en demeure de l'administration ni un contrôle", () => {
    const recent = raised(crisis, "formal_notice", 5);
    expect(formalNoticeSeverity(recent, true)).toBe("warning");
    expect(formalNoticeSeverity(recent, false)).toBe("critical");
    const config = configFor("cleaning");
    const hit = raiseTemplateEvent(crisis, "complaint", null, "", config);
    expect(isHazardPostponed(hit, "vehicle_breakdown")).toBe(true);
    expect(isHazardPostponed(hit, "social_inspection")).toBe(false);
    expect(isHazardPostponed(hit, "tax_inspection")).toBe(false);
  });

  it("laisse passer le temps devant une contre-offre discrète, puis l'oublie quand elle expire", () => {
    const quote = openOpportunities(calm)[0];
    if (quote === undefined) throw new Error("Aucune demande");
    const waiting = raiseEvent(
      { ...calm, quotes: [{ ...quote, status: "negotiating" }] },
      {
        kind: "quote_counter_offer", severity: "warning", title: "", body: "", relatedEntityId: quote.id,
        choices: [{ id: "accept", label: "", effects: [{ kind: "negotiate_quote", answer: "accept" }] }],
      },
    );
    const event = waiting.events.at(-1);
    if (event === undefined) throw new Error("Aucun événement");
    expect(isAwaitingAnswer(waiting, event)).toBe(true);
    expect(isBlocked(waiting)).toBe(false);
    expect(advanceDay(waiting, configFor("cleaning")).dayNumber).toBe(calm.dayNumber + 1);
    expect(isAwaitingAnswer({ ...waiting, quotes: [{ ...quote, status: "expired" }] }, event)).toBe(false);
  });

  it("allonge le silence d'une voix pendant une crise, sauf pour une urgence", () => {
    const event = (id: string, trigger: string, raisedOn: string, kind: "worker_sick" | "liability_missed" = "worker_sick") => ({
      id, templateId: null, kind, severity: "critical" as const, title: "", body: "", raisedOn, relatedEntityId: null,
      amount: null, choices: [], chosenOptionId: null, voicemailTriggerId: trigger,
    });
    const first = event("1", "worker_sick", "2027-03-01");
    const second = event("2", "worker_sick", "2027-03-21");
    const missed = event("3", "banker_overdraft_limit", "2027-03-01", "liability_missed");
    const later = event("4", "banker_overdraft_limit", "2027-03-21", "liability_missed");
    expect(voicemailFor(second, [first, second])).not.toBeNull();
    expect(voicemailFor(second, [missed, first, second])).toBeNull();
    expect(voicemailFor(later, [missed, later])).not.toBeNull();
  });
});

describe("coûts réels de la croissance", () => {
  const tech = configFor("tech");
  const rule = mechanicOf(tech.sector, "recurring_revenue");
  const contract = (quality: number, priceRatio: number): ClientContract => ({ quality, priceRatio }) as ClientContract;

  it("fait partir plus vite un client mal servi ou qui paie trop cher", () => {
    if (rule === undefined) throw new Error("Règle absente");
    const normal = churnRate(contract(70, 1), rule);
    expect(normal).toBe(rule.monthlyChurn);
    expect(churnRate(contract(55, 1), rule)).toBeCloseTo(normal * 2);
    expect(churnRate(contract(70, 1.2), rule)).toBeGreaterThan(normal * 2);
    expect(churnRate(contract(90, 0.9), rule)).toBeLessThan(normal);
  });

  it("facture la prospection à la signature", () => {
    const start = startGame("tech", { seed: 2 });
    const quote = openOpportunities(start)[0];
    const service = tech.sector.services.find(({ id }) => id === quote?.serviceTemplateId);
    if (quote === undefined || service === undefined) throw new Error("Aucune demande");
    const signed = acceptCustomerOffer(start, quote.id, tech);
    const debt = signed.liabilities.find(({ label }) => label === "Prospection et avant-vente");
    expect(debt?.amount).toBe(Math.round(acquisitionCostOf(service, quote.customerCounterOffer ?? 0, tech) * 1.21));
  });

  it("fait reprendre certaines missions sans les facturer davantage", () => {
    const config = configFor("construction");
    let reworked = 0;
    let isFairlyBilled = true;
    playBot(startGame("construction", { seed: 3 }), "2027-12-31", config, { onDay: (state) => {
      if (state.events.some(({ title, raisedOn }) => title === "Malfaçon à reprendre" && raisedOn === state.currentDate)) reworked += 1;
      for (const { id, status, netPrice, reworkHours } of state.contracts) {
        if (status !== "completed" || (reworkHours ?? 0) === 0) continue;
        const billed = sumCents(state.invoices.filter(({ contractId }) => contractId === id).map(({ netAmount }) => netAmount));
        if (billed > netPrice) isFairlyBilled = false;
      }
    } });
    expect(reworked).toBeGreaterThan(0);
    expect(isFairlyBilled).toBe(true);
  });
});

describe("coussin de basse saison", () => {
  it("n'existe que pour une activité saisonnière et grandit avec l'équipe", () => {
    expect(winterCushion(startGame("cleaning", { seed: 1 }), configFor("cleaning"))).toBeNull();
    const config = configFor("landscaping");
    const state = { ...startGame("landscaping", { seed: 1 }), currentDate: "2027-07-01" };
    const cushion = winterCushion(state, config);
    expect(cushion).toMatchObject({ startsOn: "2027-11-01", endsOn: "2028-02-29" });
    const costly = { ...state, company: { ...state.company, ownerMonthlyDraw: state.company.ownerMonthlyDraw + 100_000 } };
    expect((winterCushion(costly, config)?.need ?? 0) - (cushion?.need ?? 0)).toBe(400_000);
    const poor = { ...state, finances: { ...state.finances, availableCash: 0 } };
    expect(winterCushion(poor, config)?.missing).toBe(cushion?.need);
    // Sans besoin, un compte négatif ne crée pas de manque pour l'hiver.
    const free = {
      ...poor,
      finances: { ...poor.finances, availableCash: -100_000 },
      company: { ...poor.company, ownerMonthlyDraw: -10_000_000 },
    };
    expect(winterCushion(free, config)).toMatchObject({ need: 0, missing: 0 });
  });
});

describe("équilibre des secteurs", () => {
  const SEEDS = [1, 2, 3, 4, 5, 6];
  const games = SEEDS.flatMap((seed) => (["sole_proprietor", "srl"] as const).map((legalForm) => ({ seed, legalForm })));

  it.each(ALL_IDS)("%s : ni piège ni rente pour un joueur prudent", (sectorId) => {
    const config = configFor(sectorId);
    const results = games.map((options) => playBot(startGame(sectorId, options), "2028-12-31", config));
    const survivors = results.filter(({ company }) => company.status !== "bankrupt");
    expect(results.length - survivors.length).toBeLessThanOrEqual(3);
    const profits = survivors.map(({ monthlyMetrics }) => sumCents(monthlyMetrics.slice(-12).map(({ operatingResult }) => operatingResult)));
    const average = sumCents(profits) / profits.length;
    expect(average).toBeGreaterThan(toCents(15_000));
    expect(average).toBeLessThan(toCents(90_000));
  }, 60_000);

  it.each(ALL_IDS)("%s : une gestion imprudente peut mener à la faillite", (sectorId) => {
    const config = configFor(sectorId);
    const statuses = games.map((options) => playCareless(startGame(sectorId, options), "2028-12-31", config).company.status);
    expect(statuses).toContain("bankrupt");
  }, 60_000);
});

describe("graphiques", () => {
  it("attend deux mois clôturés, puis garde les derniers en euros", () => {
    const game = startGame("cleaning", { seed: 1 });
    const months = ["2027-01", "2027-02", "2027-03"].map((name, index) => month({ month: name, closingBankBalance: index * 100_050 }));
    expect(chartMonths({ ...game, monthlyMetrics: months.slice(0, 1) }, 6)).toEqual([]);
    expect(chartMonths({ ...game, monthlyMetrics: months }, 2).map((item) => [item.month, item.bankBalance])).toEqual([["2027-02", 1001], ["2027-03", 2001]]);
  });

  it("gradue l'axe en nombres ronds, zéro compris", () => {
    expect(axisTicks([0, 0])).toEqual([0, 50]);
    expect(axisTicks([1_200, 38_000])).toEqual([0, 10_000, 20_000, 30_000, 40_000]);
    expect(axisTicks([-4_300, 9_100])).toEqual([-5_000, 0, 5_000, 10_000]);
  });

  it.each(["sole_proprietor", "srl"] as const)("%s : le résultat net retire l'impôt de l'année, ni plus ni moins", (legalForm) => {
    const { monthlyMetrics, finances } = playBot(startGame("construction", { seed: 2, legalForm }), "2028-12-31", configFor("construction"));
    const taxes = sumCents(finances.closedFiscalYears.map(({ incomeTax }) => incomeTax));
    const difference = sumCents(monthlyMetrics.map(({ operatingResult, netResult }) => operatingResult - netResult));
    expect(taxes).toBeGreaterThan(0);
    expect(difference).toBe(taxes);
  });

  it("ne compte que les paiements des clients dans l'encaissé", () => {
    const { monthlyMetrics } = playBot(startGame("cleaning", { seed: 2 }), "2027-02-28", configFor("cleaning"));
    const january = monthlyMetrics[0];
    expect(january?.cashIn).toBeGreaterThanOrEqual((january?.collectedRevenue ?? 0) + toCents(15_000));
  });
});

describe("fichiers audio et documentation", () => {
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4]);
  const html = new TextEncoder().encode("<!doctype html>");

  it("reconnaît un MP3 et refuse une page d'erreur", () => {
    expect(isMp3(mp3)).toBe(true);
    expect(isMp3(new Uint8Array([0xff, 0xfb, 0x90]))).toBe(true);
    expect(isMp3(html)).toBe(false);
    expect(isMp3(new Uint8Array())).toBe(false);
  });

  it("compte les fichiers présents sans échouer sur un fichier absent", async () => {
    const { voices, sfx } = await checkAudioFiles((path) => {
      if (path.includes("onss")) return Promise.reject(new Error("absent"));
      return Promise.resolve(path.includes("worker") ? mp3 : html);
    });
    expect([voices.length, sfx.length]).toEqual([15, 9]);
    expect(voices.filter(({ isPresent }) => isPresent)).toHaveLength(3);
    expect(sfx.some(({ isPresent }) => isPresent)).toBe(false);
  });

  it("fournit un MP3 pour chaque voix et chaque bruitage", () => {
    const provided = Object.keys(import.meta.glob("../../public/audio/*/*.mp3")).map((file) => file.replace("../../public", ""));
    const expected = [...Object.values(voiceManifest), ...Object.values(sfxManifest)].map(({ path }) => path);
    expect(provided.sort()).toEqual(expected.sort());
  });

  it("documente chaque son attendu et chaque taux non confirmé", () => {
    for (const { path } of [...Object.values(voiceManifest), ...Object.values(sfxManifest)]) {
      expect(audioPage).toContain(`\`${path.slice(path.lastIndexOf("/") + 1)}\``);
    }
    const unconfirmed = Object.entries(law).flatMap(([section, params]) =>
      Object.entries(params as Record<string, { readonly status?: string }>)
        .filter(([, { status }]) => status === "to_verify" || status === "game_estimate")
        .map(([name]) => `${section}.${name}`),
    );
    const listed = [...ratesPage.matchAll(/^\| `([\w.]+)` \|/gm)].map((match) => match[1]);
    expect([...listed].sort()).toEqual([...unconfirmed].sort());
  });
});

describe("dette ancienne et crise", () => {
  it("sort de crise quand la dette est payée", () => {
    const start = startGame("cleaning", { seed: 1 });
    const owed = addLiability(start, "supplier", "Machine", 100, start.currentDate);
    const late = { ...owed, liabilities: owed.liabilities.map((item) => ({ ...item, status: "overdue" as const })) };
    expect(isInCrisis(late)).toBe(true);
    expect(isInCrisis(owed)).toBe(false);
  });
});
