import { describe, expect, it } from "vitest";
import { resolveEvent } from "./events";
import { belgianLaw as law } from "../data/laws";
import type { GameState, Invoice, Liability, Loan } from "../types/game";
import { addMonths, easterSunday, isBusinessDay } from "./calendar";
import { createNewGame } from "./newGame";
import { nextRandom } from "./random";
import { advanceDay, advanceDays, type EngineConfig } from "./simulation";
import { testSector as sector } from "./testFixtures";

const config: EngineConfig = { law, sector };

const newGame = (): GameState =>
  createNewGame(
    {
      companyName: "Test",
      legalForm: "sole_proprietor",
      region: "wallonia",
      sectorId: "cleaning",
      startDate: "2027-01-04",
      startingEquity: 1_000_000,
      seed: 42,
    },
    law,
  );

const invoice: Invoice = {
  id: "i1",
  number: "2027-001",
  customerId: "c1",
  contractId: null,
  status: "open",
  issuedOn: "2027-01-04",
  dueOn: "2027-01-06",
  netAmount: 100_000,
  vatTreatment: "standard_21",
  vatAmount: 21_000,
  expectedPaymentOn: "2027-01-08",
  paidOn: null,
  remindersSent: 0,
  lastReminderOn: null,
  adjustment: 0,
  sentViaPeppol: true,
};
const liability = (amount: number): Liability => ({
  id: "l1",
  kind: "vat",
  label: "TVA",
  amount,
  createdOn: "2027-01-04",
  dueOn: "2027-01-06",
  status: "open",
  paidOn: null,
  noticeSentOn: null,
  lateCharges: 0,
  interestUntil: null,
  planId: null,
  isFrozen: false,
});
const loan: Loan = {
  id: "p1",
  lender: "Banque",
  kind: "investment",
  principal: 120_000,
  outstanding: 120_000,
  annualRate: 0.06,
  monthlyPayment: 60_000,
  nextDueOn: "2027-01-31",
  dueDay: 31,
  arrearsSince: null,
  personalGuarantee: false,
};
const ledgerTotal = (state: GameState): number => state.ledger.reduce((total, entry) => total + entry.amount, 0);

describe("moteur journalier", () => {
  it("est déterministe et ne modifie pas l'état d'entrée", () => {
    const start = { ...newGame(), invoices: [invoice], liabilities: [liability(5_000)], loans: [loan] };
    const before = JSON.stringify(start);
    const a = advanceDays(start, 90, config);
    expect(a).toEqual(advanceDays(JSON.parse(before) as GameState, 90, config));
    expect(JSON.stringify(start)).toBe(before);
    expect(a.daysElapsed).toBe(90);
    expect(a.state.currentDate).toBe("2027-04-04");
    expect(ledgerTotal(a.state)).toBe(a.state.finances.bankBalance);
    expect(a.state.monthlyMetrics.map((m) => m.month)).toEqual(["2027-01", "2027-02", "2027-03"]);
  });

  it("signale le retard puis encaisse TVA comprise", () => {
    const start = { ...newGame(), invoices: [invoice] };
    const late = advanceDays(start, 3, config).state;
    expect(late.invoices[0]?.status).toBe("overdue");
    const paid = advanceDay(late, config);
    expect(paid.invoices[0]?.paidOn).toBe("2027-01-08");
    expect(paid.finances.bankBalance - start.finances.bankBalance).toBe(121_000);
  });

  it("réserve la TVA due sans toucher au solde bancaire", () => {
    const state = advanceDay({ ...newGame(), liabilities: [liability(50_000)] }, config);
    expect(state.finances.taxReserve).toBe(50_000);
    expect(state.finances.availableCash).toBe(state.finances.bankBalance - 50_000);
  });

  it("met la semaine en pause sur une dette impayable, une seule fois", () => {
    const start = { ...newGame(), liabilities: [liability(9_999_999)] };
    const paused = advanceDays(start, 7, config);
    expect(paused.daysElapsed).toBe(2);
    expect(paused.pausedBy.map((e) => e.kind)).toEqual(["liability_missed"]);
    const noticed = advanceDays(paused.state, 365, config);
    expect(noticed.pausedBy.map((e) => e.kind)).toEqual(["formal_notice"]);
    const warned = advanceDays(resolveEvent(noticed.state, noticed.pausedBy[0]?.id ?? "", "wait", config), 365, config);
    expect(warned.pausedBy.map((e) => e.kind)).toEqual(["bankruptcy_risk"]);
    expect(warned.state.finances.daysInPaymentDefault).toBe(30);
    const sued = advanceDays(resolveEvent(warned.state, warned.pausedBy[0]?.id ?? "", "hold", config), 365, config);
    expect(sued.pausedBy.map((e) => e.kind)).toEqual(["bankruptcy"]);
    expect(sued.state.finances.daysInPaymentDefault).toBe(60);
  });

  it("alerte au passage à découvert dans la limite autorisée", () => {
    const base = newGame();
    const amount = base.finances.bankBalance + 10_000;
    const start = {
      ...base,
      finances: { ...base.finances, overdraftLimit: 20_000 },
      liabilities: [liability(amount)],
    };
    const result = advanceDays(start, 7, config);
    expect(result.state.finances.bankBalance).toBe(-10_000);
    expect(result.pausedBy.map((e) => e.kind)).toEqual(["overdraft_started"]);
  });

  it("rembourse le crédit jusqu'à zéro en gardant l'échéance de fin de mois", () => {
    const first = advanceDays({ ...newGame(), loans: [loan] }, 27, config).state;
    expect(first.loans[0]).toMatchObject({ outstanding: 60_600, nextDueOn: "2027-02-28" });
    const end = advanceDays(first, 90, config).state;
    expect(end.loans[0]?.outstanding).toBe(0);
    expect(ledgerTotal(end)).toBe(end.finances.bankBalance);
  });

  it("attend la décision du joueur", () => {
    const start: GameState = {
      ...newGame(),
      events: [
        {
          id: "e1",
          templateId: null,
          kind: "customer_dispute",
          severity: "critical",
          raisedOn: "2027-01-04",
          title: "",
          body: "",
          relatedEntityId: null,
          amount: null,
          choices: [{ id: "ok", label: "Accepter", effects: [] }],
          chosenOptionId: null,
          voicemailTriggerId: null,
        },
      ],
    };
    expect(advanceDay(start, config)).toBe(start);
    expect(advanceDays(start, 7, config).daysElapsed).toBe(0);
  });
});

describe("calendrier et hasard", () => {
  it("connaît Pâques et les fériés belges", () => {
    expect([2025, 2026, 2027].map(easterSunday)).toEqual(["2025-04-20", "2026-04-05", "2027-03-28"]);
    expect(isBusinessDay("2027-03-29", law)).toBe(false);
    expect(isBusinessDay("2027-07-21", law)).toBe(false);
    expect(isBusinessDay("2027-07-22", law)).toBe(true);
    expect(addMonths("2027-02-28", 1, 31)).toBe("2027-03-31");
  });

  it("produit une suite répétable entre 0 et 1", () => {
    let state = 1;
    for (let i = 0; i < 1000; i += 1) {
      const roll = nextRandom(state);
      expect(roll).toEqual(nextRandom(state));
      expect(roll.value).toBeGreaterThanOrEqual(0);
      expect(roll.value).toBeLessThan(1);
      state = roll.state;
    }
  });
});

describe("belgium.json", () => {
  it("documente chaque paramètre avec un statut connu", () => {
    const { meta, ...sections } = law;
    for (const section of Object.values(sections)) {
      for (const param of Object.values(section)) {
        expect(Object.keys(meta.statusLegend)).toContain(param.status);
        for (const reason of param.varies) expect(Object.keys(meta.variesLegend)).toContain(reason);
        expect(param.note.length).toBeGreaterThan(0);
      }
    }
  });

  it("retrouve les cotisations minimales publiées pour 2026", () => {
    const c = law.selfEmployedContributions;
    const rate = c.brackets.value[0]?.rate ?? 0;
    expect((c.minimumAnnualIncome.value * rate) / 4).toBeCloseTo(890.42, 2);
    expect((c.starterMinimumAnnualIncome.value * rate) / 4).toBeCloseTo(459.82, 2);
  });
});
