import { describe, expect, it } from "vitest";
import { belgianLaw as law } from "../data/laws";
import type { GameState, Invoice, LegalForm } from "../types/game";
import { addMonths } from "./calendar";
import { createNewGame } from "./newGame";
import { advanceDay, payTaxPrepayment, type EngineConfig } from "./simulation";
import { blueCollar, testSector, whiteCollar } from "./testFixtures";
import { sumCents } from "./money";

const config: EngineConfig = { law, sector: testSector };
const EQUITY = 30_000_000;

/** Une facture de 20 000 EUR HTVA par mois, payée à temps, pendant `months` mois. */
function newCompany(legalForm: LegalForm, months: number): GameState {
  const game = createNewGame(
    {
      companyName: "Test",
      legalForm,
      region: "wallonia",
      sectorId: "cleaning",
      startDate: "2027-01-01",
      startingEquity: EQUITY,
      seed: 1,
    },
    law,
  );
  const invoices = Array.from({ length: months }, (_, index): Invoice => {
    const issuedOn = addMonths("2027-01-02", index, 2);
    return {
      id: `i${index}`,
      number: `${index}`,
      customerId: "c",
      contractId: null,
      status: "open",
      issuedOn,
      dueOn: addMonths(issuedOn, 1, 2),
      netAmount: 2_000_000,
      vatTreatment: "standard_21",
      vatAmount: 420_000,
      expectedPaymentOn: addMonths(issuedOn, 0, 20),
      paidOn: null,
      remindersSent: 0,
      sentViaPeppol: true,
    };
  });
  return { ...game, invoices, employees: [blueCollar, whiteCollar] };
}

/** L'émission des factures n'existe qu'à l'étape 3 : on ajoute ici leur TVA le jour de l'émission. */
function runUntil(state: GameState, date: string): GameState {
  let current = state;
  while (current.currentDate < date) {
    const next = advanceDay(current, config);
    const vat = sumCents(next.invoices.filter((i) => i.issuedOn === next.currentDate).map((i) => i.vatAmount));
    const { finances } = next;
    current = {
      ...next,
      finances: { ...finances, accruals: { ...finances.accruals, outputVat: finances.accruals.outputVat + vat } },
    };
  }
  return current;
}

describe("trois années complètes", () => {
  it.each<LegalForm>(["srl", "sole_proprietor"])("équilibre les comptes au centime près (%s)", (legalForm) => {
    const start = newCompany(legalForm, 36);
    const company = legalForm === "srl" ? { ...start.company, ownerMonthlyDraw: 300_000 } : start.company;
    let state = runUntil({ ...start, company }, "2028-04-05");
    state = payTaxPrepayment(state, 500_000, law);
    expect(state.finances.fiscalYear.prepayments).toEqual([500_000, 0, 0, 0]);
    state = runUntil(state, "2029-12-31");

    const { finances } = state;
    const { accruals } = finances;
    const unpaid = sumCents(state.liabilities.filter((l) => l.status !== "paid").map((l) => l.amount));
    const accrued = sumCents(Object.values(accruals)) - 2 * accruals.deductibleVat;
    const profits = sumCents(state.monthlyMetrics.map((m) => m.operatingResult));
    const taxes = sumCents(finances.closedFiscalYears.map((y) => y.incomeTax));

    expect(state.events.filter((e) => e.severity === "critical")).toEqual([]);
    expect(finances.closedFiscalYears.map((y) => y.year)).toEqual([2027, 2028, 2029]);
    expect(taxes).toBeGreaterThan(0);
    expect(finances.bankBalance - unpaid - accrued).toBe(EQUITY + profits - taxes);
    expect(sumCents(state.ledger.map((entry) => entry.amount))).toBe(finances.bankBalance);
    expect(finances.availableCash).toBe(finances.bankBalance - finances.taxReserve);
  });
});

describe("échéances de la première année", () => {
  const state = runUntil(newCompany("srl", 12), "2027-12-31");
  const dueDates = (label: string) => state.liabilities.filter((l) => l.label === label).map((l) => l.dueOn);

  it("place chaque dette à sa date", () => {
    expect(dueDates("Déclaration TVA")).toEqual(["2027-04-25", "2027-07-25", "2027-10-25", "2028-01-25"]);
    expect(dueDates("ONSS du trimestre")).toEqual(["2027-04-30", "2027-07-31", "2027-10-31", "2028-01-31"]);
    expect(dueDates("Vacances annuelles des ouvriers")).toEqual(["2028-04-30"]);
    expect(dueDates("Impôt des sociétés 2027")).toEqual(["2028-12-31"]);
    expect(dueDates("Précompte professionnel")).toHaveLength(12);
    expect(dueDates("Précompte professionnel")[0]).toBe("2027-02-15");
  });

  it("annonce l'indexation avant qu'elle ne s'applique", () => {
    const indexations = state.events.filter((e) => e.kind === "wage_indexation").map((e) => e.raisedOn);
    expect(indexations).toEqual(["2027-06-30", "2027-12-31"]);
    expect(state.employees[0]?.grossRate).toBe(1_530);
  });
});

it("remplit la réserve chaque mois, sans attendre la déclaration", () => {
  const state = runUntil(newCompany("srl", 1), "2027-01-31");
  const { accruals, taxReserve, bankBalance, availableCash } = state.finances;
  expect(accruals.outputVat).toBe(420_000);
  expect(accruals.socialSecurity).toBeGreaterThan(0);
  expect(accruals.selfEmployedContributions).toBeGreaterThan(0);
  expect(accruals.incomeTax).toBeGreaterThan(0);
  expect(taxReserve).toBeGreaterThan(420_000);
  expect(availableCash).toBe(bankBalance - taxReserve);
});

it("refuse un versement anticipé hors délai ou sans argent", () => {
  const state = newCompany("srl", 0);
  expect(payTaxPrepayment(state, EQUITY * 2, law)).toBe(state);
  const late = { ...state, currentDate: "2027-12-21" };
  expect(payTaxPrepayment(late, 1_000, law)).toBe(late);
});
