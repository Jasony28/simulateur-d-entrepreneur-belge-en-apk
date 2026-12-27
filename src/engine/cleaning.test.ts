import { describe, expect, it } from "vitest";
import { belgianLaw as law } from "../data/laws";
import { sectors } from "../data/sectors";
import type { GameState, LegalForm, SectorConfig } from "../types/game";
import { acquireAsset, missingAssets } from "./assets";
import { addDays, monthEndOf } from "./calendar";
import {
  acceptanceProbability,
  acceptCustomerOffer,
  openForBusiness,
  openOpportunities,
  sendQuote,
  serviceOf,
  workload,
} from "./contracts";
import { inspectDimona, resolveEvent } from "./events";
import { forecastCash, upcomingDeadlines } from "./forecast";
import { sumCents } from "./money";
import { createNewGame } from "./newGame";
import { advanceDay, advanceDays } from "./simulation";
import { dismissEmployee, fileDimona, hireEmployee, previewDismissal } from "./staffing";
import { grossAmount, isReceivable, reserveBreakdown, type EngineConfig } from "./state";
import { voicemailFor } from "./voicemail";

const cleaning = sectors.cleaning as SectorConfig;
const config: EngineConfig = { law, sector: cleaning };
const agent = { wageCategoryCode: "1A", workShare: 0.5, fileDimona: true };

const start = (seed: number, legalForm: LegalForm = "sole_proprietor", equity = 1_500_000): GameState =>
  openForBusiness(
    createNewGame(
      {
        companyName: "Test",
        legalForm,
        region: "wallonia",
        sectorId: "cleaning",
        startDate: "2027-01-04",
        startingEquity: equity,
        seed,
      },
      law,
    ),
    config,
  );

const answerEvents = (state: GameState): GameState =>
  state.events
    .filter((event) => event.choices.length > 0 && event.chosenOptionId === null)
    .reduce((current, event) => resolveEvent(current, event.id, event.choices[0]?.id ?? "", config), state);

/** Joueur prudent : un devis à la fois selon la capacité, petite équipe, pas de croissance sans trésorerie. */
function playBot(initial: GameState, until: string, onDay: (state: GameState) => void = () => undefined): GameState {
  let state = initial;
  while (state.currentDate < until) {
    state = answerEvents(state);
    const { weeklyCapacityHours, weeklyCommittedHours } = workload(state, config);
    const opportunities = openOpportunities(state);
    const draft = opportunities.find(({ status }) => status === "draft");
    const isWaiting = opportunities.some(({ status }) => status === "sent");
    if (draft && !isWaiting && weeklyCommittedHours < weeklyCapacityHours * 0.85) {
      state = sendQuote(state, draft.id, draft.marketPrice, config);
    }
    if (
      weeklyCommittedHours > weeklyCapacityHours * 0.8 &&
      state.employees.length < 6 &&
      state.finances.availableCash > 600_000
    ) {
      state = hireEmployee(state, agent, config);
    }
    if (state.finances.availableCash > 800_000) {
      for (const id of ["scrubber", "van"]) {
        if (!state.assets.some(({ templateId }) => templateId === id)) state = acquireAsset(state, id, "leased", config);
      }
    }
    state = advanceDay(state, config);
    onDay(state);
  }
  return state;
}

describe("équilibre du secteur nettoyage", () => {
  it.each<LegalForm>(["sole_proprietor", "srl"])("garde des comptes justes après trois ans (%s)", (legalForm) => {
    const equity = 1_500_000;
    // Les écritures anciennes sont archivées : on les relève au fil des jours.
    let drawn = 0;
    const finesDue = new Map<string, number>();
    const state = playBot(start(3, legalForm, equity), "2029-12-31", (day) => {
      for (const { date, category, amount } of day.ledger) {
        if (date === day.currentDate && category === "owner_draw") drawn += amount;
      }
      for (const { id, kind, amount } of day.liabilities) if (kind === "fine") finesDue.set(id, amount);
    });
    const { finances } = state;
    const { accruals } = finances;
    const receivables = sumCents(state.invoices.filter(isReceivable).map(grossAmount));
    const bookValue = sumCents(state.assets.map((asset) => (asset.financing === "owned" ? asset.bookValue : 0)));
    const unpaid = sumCents(state.liabilities.filter(({ status }) => status !== "paid").map(({ amount }) => amount));
    const accrued = sumCents(Object.values(accruals)) - 2 * accruals.deductibleVat;
    const profits = sumCents(state.monthlyMetrics.map(({ operatingResult }) => operatingResult));
    const taxes = sumCents(finances.closedFiscalYears.map(({ incomeTax }) => incomeTax));
    // Une amende n'est pas une charge déductible : elle réduit la valeur sans passer par le résultat.
    const fines = sumCents([...finesDue.values()]);

    expect(finances.bankBalance + receivables + bookValue - unpaid - accrued).toBe(
      equity + profits - taxes + drawn - fines,
    );
    expect(sumCents(Object.values(reserveBreakdown(state)))).toBe(finances.taxReserve);
  });

  it("est viable pour un joueur prudent, pas pour un joueur passif", () => {
    const seeds = Array.from({ length: 12 }, (_, index) => index + 1);
    const healthy = seeds.filter((seed) => {
      const state = playBot(start(seed), "2028-12-31");
      const hasNoDefault = state.finances.daysInPaymentDefault === 0;
      const receivables = sumCents(state.invoices.filter(isReceivable).map(({ netAmount }) => netAmount));
      const years = state.finances.closedFiscalYears.map(({ profitBeforeTax }) => profitBeforeTax);
      return hasNoDefault && state.finances.availableCash + receivables > 0 && years.every((profit) => profit > 0);
    });
    expect(healthy.length).toBeGreaterThanOrEqual(10);

    const passive = advanceDays(start(1), 400, config);
    expect(passive.pausedBy.map(({ severity }) => severity)).toContain("critical");
  });
});

describe("devis", () => {
  it("propose au départ des demandes réalisables avec le matériel de base", () => {
    const state = start(5);
    expect(openOpportunities(state)).toHaveLength(cleaning.market.startingOpportunities);
    for (const quote of state.quotes) {
      const service = serviceOf(quote.serviceTemplateId, config);
      expect(service && missingAssets(state, service, config)).toEqual([]);
      const customer = state.customers.find(({ id }) => id === quote.customerId);
      expect(quote.vatTreatment).toBe(customer?.kind === "business" ? "reverse_charge" : "standard_21");
    }
  });

  it("signe tout de suite au budget du client, et baisse les chances quand le prix monte", () => {
    const state = start(5);
    const quote = state.quotes[0];
    if (quote === undefined) throw new Error("aucune demande");
    const cheap = acceptanceProbability(state, quote, quote.marketPrice * 0.9, config);
    expect(cheap).toBeGreaterThan(acceptanceProbability(state, quote, quote.marketPrice * 1.2, config));

    const signed = acceptCustomerOffer(state, quote.id, config);
    expect(signed.contracts[0]).toMatchObject({ netPrice: quote.customerCounterOffer, status: "planned" });
    expect(signed.quotes[0]?.status).toBe("accepted");
    expect(acceptCustomerOffer(signed, quote.id, config)).toBe(signed);
  });

  it("facture le mois presté avec la TVA dans la réserve", () => {
    let state = start(5);
    for (const quote of state.quotes) state = acceptCustomerOffer(state, quote.id, config);
    state = answerEvents(state);
    while (state.currentDate < "2027-02-28") state = advanceDay(answerEvents(state), config);
    const recurring = state.contracts.find(({ billing }) => billing === "monthly_recurring");
    const invoices = state.invoices.filter(({ contractId }) => contractId === recurring?.id);
    expect(invoices.map(({ issuedOn }) => issuedOn)).toEqual(["2027-01-31", "2027-02-28"]);
    expect(invoices[1]?.netAmount).toBe(recurring?.netPrice);
    const vat = sumCents(state.invoices.map(({ vatAmount }) => vatAmount));
    expect(state.finances.accruals.outputVat).toBe(vat);
  });

  it("perd un contrat quand les heures ne suivent pas", () => {
    let state = start(5);
    for (const quote of state.quotes) state = acceptCustomerOffer(state, quote.id, config);
    const overloaded: GameState = {
      ...state,
      contracts: state.contracts.map((contract) => ({
        ...contract,
        billing: "monthly_recurring",
        nextInvoiceOn: monthEndOf(contract.startsOn),
        requiredHours: 400,
      })),
    };
    state = overloaded;
    for (let day = 0; day < 100; day += 1) state = advanceDay(answerEvents(state), config);
    expect(state.events.some(({ kind }) => kind === "contract_lost")).toBe(true);
    expect(state.company.reputation).toBeLessThan(overloaded.company.reputation);
  });
});

describe("équipe et Dimona", () => {
  const inspection = cleaning.events.find(({ kind }) => kind === "social_inspection");
  if (inspection === undefined) throw new Error("contrôle ONSS absent");

  it("sanctionne l'oubli de Dimona, puis régularise", () => {
    const hired = advanceDays(hireEmployee(start(1), { ...agent, fileDimona: false }, config), 2, config).state;
    const fined = inspectDimona(hired, inspection, 0, config);
    expect(fined.events.at(-1)).toMatchObject({ kind: "dimona_missing", amount: 667_409, severity: "critical" });
    expect(fined.liabilities.filter(({ kind }) => kind === "fine").map(({ amount }) => amount)).toEqual([300_000]);
    expect(inspectDimona(fined, inspection, 0, config).events.at(-1)?.kind).toBe("social_inspection");

    const declared = fileDimona(hired, hired.employees[0]?.id ?? "");
    expect(inspectDimona(declared, inspection, 1, config).events.at(-1)?.kind).toBe("social_inspection");
  });

  it("refuse un temps partiel sous le minimum et réserve le premier engagement au bon rang", () => {
    const state = start(1);
    expect(hireEmployee(state, { ...agent, workShare: 0.1 }, config)).toBe(state);
    const two = hireEmployee(hireEmployee(state, agent, config), agent, config);
    expect(two.employees.map(({ firstHireRank }) => firstHireRank)).toEqual([1, 2]);
    expect(new Set(two.employees.map(({ name }) => name)).size).toBe(2);
  });

  it("licencie avec préavis ou indemnité", () => {
    const hired = advanceDays(hireEmployee(start(1), agent, config), 5, config).state;
    const id = hired.employees[0]?.id ?? "";
    const preview = previewDismissal(hired, id, config);
    expect(preview?.indemnity.weeks).toBe(1);
    expect(dismissEmployee(hired, id, "notice", config).employees[0]?.endsOn).toBe(addDays(hired.currentDate, 7));
    const immediate = dismissEmployee(hired, id, "indemnity", config);
    expect(immediate.employees[0]?.endsOn).toBe(hired.currentDate);
    expect(immediate.liabilities.at(-1)).toMatchObject({ kind: "wages", amount: preview?.indemnity.net });
  });
});

describe("prévisions et messages", () => {
  it("annonce TVA, ONSS, précompte, cotisations et Peppol à leur date", () => {
    const state = advanceDays(hireEmployee(start(1), { ...agent, workShare: 1 }, config), 1, config).state;
    const withVat = { ...state, finances: { ...state.finances, accruals: { ...state.finances.accruals, outputVat: 50_000 } } };
    const dates = Object.fromEntries(upcomingDeadlines(withVat, config).map(({ label, dueOn }) => [label, dueOn]));
    expect(dates).toMatchObject({
      "Abonnement Peppol": "2027-01-31",
      "Précompte professionnel": "2027-02-15",
      "Cotisations sociales du dirigeant": "2027-03-31",
      "TVA de la période en cours": "2027-04-25",
      "ONSS du trimestre en cours": "2027-04-30",
    });
  });

  it("signale un risque de découvert quand la caisse est vide", () => {
    const state = start(1);
    expect(forecastCash(state, config).risk).toBe("low");
    expect(forecastCash({ ...state, finances: { ...state.finances, bankBalance: 50_000 } }, config).risk).toBe("high");
  });

  it("ne répète pas une voix pendant son délai de reprise", () => {
    const base = start(1).events[0];
    const sick = {
      id: "a",
      templateId: null,
      kind: "worker_sick" as const,
      severity: "critical" as const,
      raisedOn: "2027-02-01",
      title: "",
      body: "",
      relatedEntityId: null,
      amount: null,
      choices: [],
      chosenOptionId: null,
      voicemailTriggerId: "worker_sick",
    };
    const again = { ...sick, id: "b", raisedOn: "2027-02-05" };
    const later = { ...sick, id: "c", raisedOn: "2027-03-01" };
    const all = [sick, again, later];
    expect(base).toBeUndefined();
    expect(all.map((event) => voicemailFor(event, all)?.voiceId ?? null)).toEqual([
      "voice_worker_sick_01",
      null,
      "voice_worker_sick_01",
    ]);
  });
});
