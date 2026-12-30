import { describe, expect, it } from "vitest";
import { sectors } from "../data/sectors";
import type { GameState } from "../types/game";
import { missingAssets } from "./assets";
import { addDays, monthEndOf } from "./calendar";
import { openOpportunities, serviceOf } from "./contracts";
import { inspectCompany } from "./events";
import { forecastCash, upcomingDeadlines } from "./forecast";
import { sumCents } from "./money";
import { acceptanceProbability, acceptCustomerOffer } from "./quotes";
import { advanceDay, advanceDays } from "./simulation";
import { dismissEmployee, fileDimona, hireEmployee, previewDismissal } from "./staffing";
import { answerEvents, configFor, startGame } from "./testBot";
import { voicemailFor } from "./voicemail";

const { cleaning } = sectors;
const config = configFor("cleaning");
const agent = { wageCategoryCode: "1A", workShare: 0.5, fileDimona: true };
const start = (seed: number): GameState => startGame("cleaning", { seed });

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
    const cheap = acceptanceProbability(state, quote, { ...quote, netPrice: quote.marketPrice * 0.9 }, config);
    expect(cheap).toBeGreaterThan(acceptanceProbability(state, quote, { ...quote, netPrice: quote.marketPrice * 1.2 }, config));

    const signed = acceptCustomerOffer(state, quote.id, config);
    expect(signed.contracts[0]).toMatchObject({ netPrice: quote.customerCounterOffer, status: "planned" });
    expect(signed.quotes[0]?.status).toBe("accepted");
    expect(acceptCustomerOffer(signed, quote.id, config)).toBe(signed);
  });

  it("facture le mois presté avec la TVA dans la réserve", () => {
    let state = start(5);
    for (const quote of state.quotes) state = acceptCustomerOffer(state, quote.id, config);
    state = answerEvents(state, config);
    while (state.currentDate < "2027-02-28") state = advanceDay(answerEvents(state, config), config);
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
    for (let day = 0; day < 100; day += 1) state = advanceDay(answerEvents(state, config), config);
    expect(state.events.some(({ kind }) => kind === "contract_lost")).toBe(true);
    expect(state.company.reputation).toBeLessThan(overloaded.company.reputation);
  });
});

describe("équipe et Dimona", () => {
  const inspection = cleaning.events.find(({ kind }) => kind === "social_inspection");
  if (inspection === undefined) throw new Error("contrôle ONSS absent");

  it("sanctionne l'oubli de Dimona, puis régularise", () => {
    const hired = advanceDays(hireEmployee(start(1), { ...agent, fileDimona: false }, config), 2, config).state;
    const fined = inspectCompany(hired, inspection, 0, config);
    // La cotisation réclamée est une charge ; l'amende, non déductible, n'en est pas une.
    const contribution = fined.liabilities.find(({ kind }) => kind === "social_security")?.amount ?? 0;
    expect(contribution).toBeGreaterThan(0);
    expect(fined.finances.monthExpenses - hired.finances.monthExpenses).toBe(contribution);
    expect(fined.events.at(-1)).toMatchObject({ kind: "dimona_missing", amount: 667_409, severity: "critical" });
    expect(fined.liabilities.filter(({ kind }) => kind === "fine").map(({ amount }) => amount)).toEqual([300_000]);
    expect(inspectCompany(fined, inspection, 0, config).events.at(-1)?.kind).toBe("social_inspection");

    const declared = fileDimona(hired, hired.employees[0]?.id ?? "");
    expect(inspectCompany(declared, inspection, 1, config).events.at(-1)?.kind).toBe("social_inspection");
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
