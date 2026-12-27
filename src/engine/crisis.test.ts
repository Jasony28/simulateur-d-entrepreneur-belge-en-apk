/// <reference types="vite/client" />
/** Étape 5 : négociation, crédits, impayés, PRJ, faillite et contrôles. */
import { describe, expect, it } from "vitest";
import { voicemailTriggers } from "../data/audioManifest";
import { belgianLaw as law } from "../data/laws";
import { sectorChoices, sectors } from "../data/sectors";
import type { GameState, Invoice, LegalForm, Liability, Quote } from "../types/game";
import { assessCredit, loanSchedule, monthlyInstalment, requestCredit, type CreditRequest } from "./banking";
import { addDays } from "./calendar";
import { issueCreditNote, lateChargesFor, pursueInvoice } from "./collections";
import { openOpportunities, performContractWork, winContract } from "./contracts";
import { negotiatePaymentPlan, settleDueLiabilities } from "./debts";
import { inspectCompany, raiseScheduledEvents, resolveEvent } from "./events";
import { raiseTemplateEvent } from "./eventTemplates";
import { eventHistory } from "./history";
import {
  assessFinancialHealth,
  bankruptcyOutcome,
  creditorApproval,
  declareBankruptcy,
  frozenDebt,
  isPlanLegal,
  openReorganisation,
  progressReorganisation,
  proposePlan,
} from "./insolvency";
import {
  acceptanceProbability,
  decideQuotes,
  indexationClause,
  marginOf,
  negotiateQuote,
  priceForMargin,
  sendQuote,
  termOptions,
} from "./quotes";
import { advanceDay, advanceDays } from "./simulation";
import { hireEmployee } from "./staffing";
import { addLiability, grossAmount } from "./state";
import { configFor, startGame } from "./testBot";
import { voicemailFor } from "./voicemail";

const config = configFor("cleaning");
const start = (legalForm: LegalForm = "sole_proprietor"): GameState => startGame("cleaning", { seed: 5, legalForm });
const lastEvent = (state: GameState) => state.events.at(-1);
const onDate = (state: GameState, currentDate: string): GameState => ({ ...state, currentDate });
const withBalance = (state: GameState, bankBalance: number): GameState => ({
  ...state,
  finances: { ...state.finances, bankBalance, availableCash: bankBalance - state.finances.taxReserve },
});
const SEEDS = Array.from({ length: 200 }, (_, index) => index * 7919 + 1);

describe("devis et négociation", () => {
  const state = start();
  const business = state.quotes.find(
    (quote) => state.customers.find(({ id }) => id === quote.customerId)?.kind === "business",
  );
  if (business === undefined) throw new Error("Aucun client professionnel");
  const quote: Quote = { ...business, requestedTermDays: 60, paymentTermDays: 60 };
  const game: GameState = { ...state, quotes: [quote] };
  const chance = (changes: Partial<Quote>): number => acceptanceProbability(game, quote, { ...quote, ...changes }, config);

  it("calcule le prix qui donne la marge choisie", () => {
    expect(marginOf(quote, priceForMargin(quote, 0.3))).toBeCloseTo(0.3, 1);
    expect(marginOf(quote, quote.estimatedCost * 0.9)).toBeLessThan(0);
  });

  it("baisse la chance d'accord si le prix monte, si le délai raccourcit ou avec une clause", () => {
    const base = chance({ hasIndexation: false });
    expect(chance({ hasIndexation: false, netPrice: quote.marketPrice * 1.2 })).toBeLessThan(base);
    expect(chance({ hasIndexation: false, paymentTermDays: 30 })).toBeLessThan(base);
    expect(chance({ hasIndexation: true })).toBeLessThan(base);
    expect(chance({ netPrice: quote.marketPrice * 5 })).toBe(0.02);
  });

  it("propose 30 à 60 jours aux entreprises, et refuse un délai hors liste", () => {
    expect(termOptions(game, quote, config)).toEqual([30, 45, 60]);
    expect(sendQuote(game, quote.id, { ...quote, paymentTermDays: 90 }, config)).toBe(game);
  });

  it("réserve la clause carburant au transport", () => {
    expect(indexationClause(game, quote, config)).toBe("annual_revision");
    const transport = startGame("transport", { seed: 1 });
    const clauses = transport.quotes.map((item) => indexationClause(transport, item, configFor("transport")));
    expect(clauses.some((clause) => clause?.includes("fuel"))).toBe(true);
  });

  /** Cherche un tirage où le client négocie un devis trop cher. */
  const negotiated = (terms: Partial<Quote>): GameState => {
    const sent: Quote = { ...quote, ...terms, status: "sent", decisionOn: state.currentDate, acceptance: 0.1 };
    for (const rngState of SEEDS) {
      const decided = decideQuotes({ ...game, quotes: [sent], rngState }, config);
      if (decided.quotes[0]?.status === "negotiating") return decided;
    }
    throw new Error("Aucune négociation");
  };

  it("fait une contre-offre sur le prix, que le joueur peut accepter ou relancer", () => {
    const netPrice = quote.marketPrice * 1.15;
    const open = negotiated({ netPrice });
    const offer = open.quotes[0]?.customerCounterOffer ?? 0;
    expect(offer).toBeLessThan(netPrice);
    expect(offer).toBeGreaterThan(quote.customerCounterOffer ?? 0);
    expect(openOpportunities(open)).toHaveLength(1);
    const event = lastEvent(open);
    expect(event).toMatchObject({ kind: "quote_counter_offer", amount: offer });
    expect(advanceDay(open, config)).toBe(open);

    const signed = resolveEvent(open, event?.id ?? "", "accept", config);
    expect(signed.contracts[0]?.netPrice).toBe(offer);
    const pushed = negotiateQuote(open, quote.id, "halfway", config).quotes[0];
    expect(pushed).toMatchObject({ status: "sent", negotiationRound: 1 });
    expect(pushed?.netPrice).toBeGreaterThan(offer);
    expect(pushed?.netPrice).toBeLessThan(netPrice);
    expect(negotiateQuote(open, quote.id, "refuse", config).quotes[0]?.status).toBe("rejected");
  });

  it("fait une contre-offre sur le délai quand le prix convient", () => {
    const open = negotiated({ netPrice: quote.customerCounterOffer ?? 0, paymentTermDays: 30 });
    expect(open.quotes[0]?.counterTermDays).toBe(60);
    expect(negotiateQuote(open, quote.id, "accept", config).contracts[0]?.paymentTermDays).toBe(60);
  });

  it("nuit à la réputation quand un prix excessif est refusé", () => {
    const sent: Quote = { ...quote, netPrice: quote.marketPrice * 2, status: "sent", decisionOn: state.currentDate, acceptance: 0, negotiationRound: 2 };
    const refused = decideQuotes({ ...game, quotes: [sent] }, config);
    expect(refused.company.reputation).toBe(state.company.reputation - 1);
    expect(refused.quotes[0]?.status).toBe("rejected");
  });

  it("prévient quand le contrat signé est à perte", () => {
    const signed = winContract(game, { ...quote, netPrice: quote.estimatedCost - 100 }, config);
    expect(signed.events.find(({ kind }) => kind === "quote_signed")?.body).toContain("sous votre coût estimé");
  });
});

describe("crédits", () => {
  const rich = withBalance(start("srl"), 5_000_000);
  const cash: CreditRequest = { product: "cash_credit", amount: 1_000_000, months: 24, assetTemplateId: null };
  const decide = (state: GameState): GameState => {
    let current = state;
    while (current.finances.creditApplication?.status === "pending") current = advanceDay(current, config);
    return current;
  };

  it("amortit exactement le capital, intérêts compris", () => {
    const payment = monthlyInstalment(1_000_000, 0.06, 12);
    const loan = { id: "l", lender: "B", kind: "cash_credit", principal: 1_000_000, outstanding: 1_000_000, annualRate: 0.06, monthlyPayment: payment, nextDueOn: "2027-02-28", dueDay: 31, arrearsSince: null, personalGuarantee: false } as const;
    const lines = loanSchedule(loan);
    expect(lines).toHaveLength(12);
    expect(lines.reduce((sum, { principal }) => sum + principal, 0)).toBe(1_000_000);
    expect(lines.at(-1)?.outstanding).toBe(0);
    expect(lines[1]?.dueOn).toBe("2027-03-31");
  });

  it("accorde un crédit à une entreprise solide et verse les fonds à la signature", () => {
    expect(assessCredit(rich, cash).isApproved).toBe(true);
    const offered = decide(requestCredit(rich, cash, config));
    const event = offered.events.find(({ kind }) => kind === "loan_approved");
    expect(event).toMatchObject({ voicemailTriggerId: "banker_loan_approved", chosenOptionId: null });
    expect(offered.loans).toEqual([]);
    const signed = resolveEvent(offered, event?.id ?? "", "sign", config);
    expect(signed.finances.bankBalance - offered.finances.bankBalance).toBe(1_000_000);
    expect(signed.loans[0]).toMatchObject({ outstanding: 1_000_000, personalGuarantee: true });
    const declined = resolveEvent(offered, event?.id ?? "", "decline", config);
    expect(declined.loans).toEqual([]);
    expect(declined.finances.creditApplication).toBeNull();
  });

  it("refuse selon l'endettement et l'argent réellement disponible", () => {
    const failures = (state: GameState, request = cash) =>
      assessCredit(state, request).criteria.filter(({ isMet }) => !isMet).map(({ id }) => id);
    expect(failures(rich)).toEqual([]);
    expect(failures(rich, { ...cash, amount: 20_000_000 })).toContain("debt_ratio");
    // L'argent est en banque, mais il appartient au fisc.
    const reserved = { ...rich, finances: { ...rich.finances, availableCash: 0 } };
    expect(failures(reserved)).toEqual(["available_cash"]);
    const refused = decide(requestCredit(withBalance(rich, 50_000), cash, config));
    expect(refused.events.find(({ kind }) => kind === "loan_refused")).toMatchObject({
      voicemailTriggerId: "banker_loan_refused",
    });
    expect(refused.loans).toEqual([]);
  });

  it("achète le matériel prévu au moment de la signature", () => {
    const template = config.sector.assets.find(({ id }) => id === "van");
    if (template === undefined) throw new Error("Pas de camionnette");
    const request: CreditRequest = { product: "vehicle", amount: template.purchasePrice * 100, months: 60, assetTemplateId: "van" };
    const wealthy = withBalance(rich, 9_000_000);
    const offered = decide(requestCredit(wealthy, request, config));
    const event = offered.events.find(({ kind }) => kind === "loan_approved");
    const signed = resolveEvent(offered, event?.id ?? "", "sign", config);
    expect(signed.assets.map(({ templateId }) => templateId)).toContain("van");
    expect(signed.loans[0]?.kind).toBe("vehicle");
    expect(requestCredit(wealthy, { ...request, amount: 1 }, config)).toBe(wealthy);
  });

  it("relève le découvert autorisé et facture les intérêts des jours en négatif", () => {
    const line: CreditRequest = { product: "credit_line", amount: 1_000_000, months: 0, assetTemplateId: null };
    const offered = decide(requestCredit(rich, line, config));
    const event = offered.events.find(({ kind }) => kind === "loan_approved");
    const signed = resolveEvent(offered, event?.id ?? "", "sign", config);
    expect(signed.finances.overdraftLimit).toBe(1_000_000);
    const overdrawn = advanceDay(withBalance({ ...signed, liabilities: [] }, -365_000), config);
    expect(overdrawn.finances.overdraftInterest).toBe(95);
  });
});

const invoiceOf = (state: GameState, changes: Partial<Invoice> = {}): GameState => ({
  ...state,
  customers: [{ id: "c1", name: "ACME", kind: "business", isVatRegistered: true, countryCode: "BE", paymentReliability: 0 }],
  invoices: [
    {
      id: "i1", number: "2027-001", customerId: "c1", contractId: null, status: "overdue", issuedOn: "2027-01-04",
      dueOn: "2027-02-03", netAmount: 1_000_000, vatTreatment: "standard_21", vatAmount: 210_000, expectedPaymentOn: null,
      paidOn: null, remindersSent: 0, lastReminderOn: null, adjustment: 0, sentViaPeppol: true, ...changes,
    },
  ],
});

describe("clients en retard", () => {
  const late = onDate(invoiceOf(start()), "2027-03-05");

  it("réclame intérêts et indemnité aux entreprises, pas aux particuliers", () => {
    const { lateInterestRate, lateFixedCompensation } = law.invoicing;
    const interest = Math.round((1_210_000 * lateInterestRate.value * 30) / 365);
    expect(lateChargesFor(late, late.invoices[0]!, law)).toBe(interest + lateFixedCompensation.value * 100);
    const customer = { ...late.customers[0]!, kind: "private" as const };
    expect(lateChargesFor({ ...late, customers: [customer] }, late.invoices[0]!, law)).toBe(0);
  });

  it("avance par étapes, une semaine entre deux", () => {
    const reminded = pursueInvoice(late, "i1", config);
    expect(reminded.invoices[0]).toMatchObject({ remindersSent: 1, adjustment: 0 });
    expect(pursueInvoice(reminded, "i1", config)).toBe(reminded);
    const noticed = pursueInvoice(onDate(reminded, "2027-03-12"), "i1", config);
    expect(noticed.invoices[0]?.adjustment).toBeGreaterThan(4_000);
    expect(noticed.company.reputation).toBe(late.company.reputation - 1);
  });

  it("finit par un paiement ou une perte, avec récupération de la TVA", () => {
    const results = SEEDS.slice(0, 60).map((rngState) => {
      const base = { ...late, rngState, invoices: [{ ...late.invoices[0]!, remindersSent: 2 }] };
      return { base, after: pursueInvoice(base, "i1", config) };
    });
    const lost = results.find(({ after }) => after.invoices[0]?.status === "written_off");
    const paid = results.find(({ after }) => after.invoices[0]?.expectedPaymentOn !== null);
    if (lost === undefined || paid === undefined) throw new Error("Une issue ne se produit jamais");
    expect(lost.after.finances.accruals.outputVat - lost.base.finances.accruals.outputVat).toBe(-210_000);
    expect(lastEvent(lost.after)).toMatchObject({ kind: "invoice_written_off", amount: 1_000_000 });
  });

  it("réduit la facture et la TVA avec une note de crédit", () => {
    const credited = issueCreditNote(late, "i1", 0.2);
    expect(grossAmount(credited.invoices[0]!)).toBe(968_000);
    expect(credited.finances.accruals.outputVat - late.finances.accruals.outputVat).toBe(-42_000);
  });
});

/** Entreprise sans le sou, avec une dette ONSS et une dette fournisseur en retard. */
function indebted(legalForm: LegalForm = "sole_proprietor", amount = 2_000_000): GameState {
  const base = withBalance({ ...start(legalForm), liabilities: [], quotes: [] }, 0);
  const owed = addLiability(base, "social_security", "ONSS du trimestre", amount, base.currentDate);
  const both = addLiability(owed, "supplier", "Machine", amount / 2, base.currentDate);
  return settleDueLiabilities(both, config);
}
const debtOf = (state: GameState, kind: Liability["kind"]): Liability => {
  const found = state.liabilities.find((liability) => liability.kind === kind);
  if (found === undefined) throw new Error("Dette absente");
  return found;
};

describe("dettes en retard", () => {
  it("signale un seul refus de la banque pour toutes les dettes du jour", () => {
    const events = indebted().events.filter(({ kind }) => kind === "liability_missed");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ amount: 3_000_000, voicemailTriggerId: "banker_overdraft_limit" });
  });

  it("met en demeure après 15 jours, avec majoration ONSS et indemnité fournisseur", () => {
    const { pausedBy, state } = advanceDays(indebted(), 20, config);
    expect(pausedBy.map(({ kind }) => kind)).toEqual(["formal_notice"]);
    expect(pausedBy[0]?.voicemailTriggerId).toBe("accountant_unpaid_debt");
    expect(debtOf(state, "social_security").lateCharges).toBe(200_000);
    expect(debtOf(state, "supplier").lateCharges).toBe(4_000);
  });

  it("ajoute les intérêts légaux à la fin du mois", () => {
    let state = advanceDays(indebted(), 20, config).state;
    state = resolveEvent(state, lastEvent(state)?.id ?? "", "wait", config);
    state = advanceDays(state, 31, config).state;
    expect(state.currentDate).toBe("2027-01-31");
    const interest = Math.round((2_000_000 * law.lateCharges.onssInterestRate.value * 27) / 365);
    expect(debtOf(state, "social_security").lateCharges).toBe(200_000 + interest);
  });

  it("étale une dette ; une tranche manquée annule le plan et tout accord futur", () => {
    const state = indebted();
    const debt = debtOf(state, "social_security");
    const planned = withBalance(negotiatePaymentPlan(state, debt.id, 12, config), -250_000);
    const instalments = planned.liabilities.filter(({ planId }) => planId !== null);
    expect(instalments).toHaveLength(12);
    expect(instalments.reduce((sum, { amount }) => sum + amount, 0)).toBeGreaterThan(debt.amount);
    expect(negotiatePaymentPlan(state, debt.id, 60, config)).toBe(state);

    const broken = settleDueLiabilities(onDate(planned, instalments[0]!.dueOn), config);
    const left = broken.liabilities.filter(({ kind }) => kind === "social_security");
    expect(left.every(({ status, planId }) => status === "overdue" && planId === null)).toBe(true);
    expect(negotiatePaymentPlan(broken, left[0]!.id, 12, config)).toBe(broken);
  });
});

describe("réorganisation judiciaire", () => {
  const inDefault = (state: GameState, days: number): GameState => ({
    ...state,
    finances: { ...state.finances, daysInPaymentDefault: days },
  });

  it("propose une PRJ après un mois de défaut, puis prononce la faillite sans réaction", () => {
    const warned = assessFinancialHealth(inDefault(indebted(), 29), config);
    const event = lastEvent(warned);
    expect(event).toMatchObject({ kind: "bankruptcy_risk", voicemailTriggerId: "accountant_bankruptcy_risk" });
    expect(resolveEvent(warned, event?.id ?? "", "reorganise", config).company.status).toBe("judicial_reorganisation");
    expect(resolveEvent(warned, event?.id ?? "", "bankruptcy", config).company.status).toBe("bankrupt");
    expect(assessFinancialHealth(inDefault(indebted(), 59), config).company.status).toBe("bankrupt");
  });

  it("gèle les anciennes dettes, pas les nouvelles", () => {
    const opened = openReorganisation(indebted(), config);
    expect(frozenDebt(opened)).toBe(3_000_000);
    expect(opened.company.judicialReorganisation?.protectionEndsOn).toBe("2027-05-31");
    const newDebt = addLiability(opened, "supplier", "Nouvelle", 500_000, opened.currentDate);
    const settled = settleDueLiabilities(newDebt, config);
    expect(settled.liabilities.filter(({ status }) => status === "overdue").map(({ label }) => label)).toEqual(["Nouvelle"]);
    expect(openReorganisation(opened, config)).toBe(opened);
  });

  it("respecte le minimum légal et convainc mieux avec une meilleure offre", () => {
    const opened = openReorganisation(indebted(), config);
    expect(isPlanLegal({ repaymentShare: 0.19, years: 3 }, law)).toBe(false);
    expect(isPlanLegal({ repaymentShare: 0.5, years: 6 }, law)).toBe(false);
    expect(proposePlan(opened, { repaymentShare: 0.1, years: 1 }, config)).toBe(opened);
    expect(creditorApproval(opened, { repaymentShare: 0.9, years: 2 })).toBeGreaterThan(
      creditorApproval(opened, { repaymentShare: 0.3, years: 5 }),
    );
  });

  it("homologue ou rejette le plan selon le vote", () => {
    const proposed = proposePlan(openReorganisation(indebted(), config), { repaymentShare: 0.5, years: 2 }, config);
    const voteDay = onDate(proposed, proposed.company.judicialReorganisation?.voteOn ?? "");
    const outcomes = SEEDS.map((rngState) => progressReorganisation({ ...voteDay, rngState }, config));
    const approved = outcomes.find(({ company }) => company.status === "active");
    const rejected = outcomes.find(({ company }) => company.status === "judicial_reorganisation");
    if (approved === undefined || rejected === undefined) throw new Error("Une issue ne se produit jamais");
    const plan = approved.liabilities.filter(({ planId }) => planId !== null);
    expect(plan).toHaveLength(16);
    expect(plan.reduce((sum, { amount }) => sum + amount, 0)).toBe(1_500_000);
    expect(rejected.company.judicialReorganisation?.voteOn).toBeNull();
    expect(frozenDebt(rejected)).toBe(3_000_000);
    const last = proposePlan(rejected, { repaymentShare: 0.8, years: 1 }, config);
    const lastVote = onDate(last, last.company.judicialReorganisation?.voteOn ?? "");
    const ends = SEEDS.map((rngState) => progressReorganisation({ ...lastVote, rngState }, config).company.status);
    expect(new Set(ends)).toEqual(new Set(["active", "bankrupt"]));
  });

  it("se convertit en faillite à la fin du sursis sans plan", () => {
    const opened = openReorganisation(indebted(), config);
    const ended = progressReorganisation(onDate(opened, "2027-05-31"), config);
    expect(ended.company.status).toBe("bankrupt");
    expect(advanceDay(ended, config)).toBe(ended);
  });
});

describe("faillite", () => {
  const recommended = sectors.cleaning.startingCapital.recommended * 100;
  const srl = (startingEquity: number, currentDate: string): GameState => {
    const state = indebted("srl", 10_000_000);
    return onDate({ ...state, company: { ...state.company, startingEquity } }, currentDate);
  };

  it("engage tous les biens d'une personne physique", () => {
    const { personalLiability, shortfall, cause } = bankruptcyOutcome(indebted("sole_proprietor", 10_000_000), config);
    expect(shortfall).toBeGreaterThan(0);
    expect(personalLiability).toBe(shortfall);
    expect(cause).toBe("unlimited_liability");
  });

  it("met une part à charge du fondateur d'une SRL de moins de trois ans sous-capitalisée", () => {
    const { personalLiability, shortfall, cause } = bankruptcyOutcome(srl(recommended * 0.3, "2029-12-31"), config);
    expect(cause).toBe("insufficient_equity");
    expect(personalLiability).toBe(Math.round(shortfall * law.insolvency.founderLiabilityShare.value));
  });

  it("protège le fondateur après trois ans ou avec un capital suffisant", () => {
    expect(bankruptcyOutcome(srl(recommended * 0.3, "2030-01-05"), config).personalLiability).toBe(0);
    expect(bankruptcyOutcome(srl(recommended, "2028-01-05"), config)).toMatchObject({ personalLiability: 0, cause: "none" });
  });

  it("réclame le crédit cautionné même après trois ans", () => {
    const loan = { id: "l", lender: "B", kind: "cash_credit", principal: 900_000, outstanding: 900_000, annualRate: 0.06, monthlyPayment: 50_000, nextDueOn: "2030-02-01", dueDay: 1, arrearsSince: null, personalGuarantee: true } as const;
    const outcome = bankruptcyOutcome({ ...srl(recommended, "2030-06-01"), loans: [loan] }, config);
    expect(outcome).toMatchObject({ personalLiability: 900_000, cause: "personal_guarantee" });
  });

  it("n'est prononcée qu'une fois", () => {
    const bankrupt = declareBankruptcy(indebted(), "Aveu.", config);
    expect(declareBankruptcy(bankrupt, "Aveu.", config)).toBe(bankrupt);
  });
});

describe("contrôles et événements différés", () => {
  const inspection = config.sector.events.find(({ id }) => id === "onss_inspection")!;
  const hire = (fileDimona: boolean): GameState =>
    hireEmployee(withBalance(start(), 5_000_000), { wageCategoryCode: "1A", workShare: 1, fileDimona }, config);
  const working = (fileDimona: boolean): GameState => {
    const state = hire(fileDimona);
    return onDate(state, state.employees[0]!.startsOn);
  };

  it("laisse tranquille l'employeur en ordre, sanctionne une Dimona oubliée et revient plus tard", () => {
    const clean = inspectCompany(working(true), inspection, 0, config);
    expect(lastEvent(clean)?.kind).toBe("social_inspection");
    expect(clean.liabilities.filter(({ kind }) => kind === "fine")).toEqual([]);

    const caught = inspectCompany(working(false), inspection, 0, config);
    expect(lastEvent(caught)).toMatchObject({ kind: "dimona_missing", voicemailTriggerId: "onss_dimona_missing" });
    expect(caught.liabilities.some(({ kind }) => kind === "fine")).toBe(true);
    expect(caught.employees[0]?.dimonaFiledOn).toBe(caught.currentDate);
    const followUp = caught.operations.scheduledEvents[0];
    expect(followUp?.templateId).toBe("onss_inspection");
    const revisited = raiseScheduledEvents(onDate(caught, followUp?.dueOn ?? ""), config);
    expect(lastEvent(revisited)?.kind).toBe("social_inspection");
    expect(revisited.operations.scheduledEvents).toEqual([]);
  });

  it("immobilise le véhicule et bloque le travail qui en dépend", () => {
    const landscaping = configFor("landscaping");
    const base = startGame("landscaping", { seed: 1 });
    const signed = winContract(base, base.quotes[0]!, landscaping);
    const contract = signed.contracts[0]!;
    const ready = onDate(signed, contract.startsOn);
    expect(performContractWork(ready, landscaping).contracts[0]?.completedHours).toBeGreaterThan(0);

    const van = ready.assets.find(({ templateId }) => templateId === "van")!;
    const raised = raiseTemplateEvent(ready, "major_breakdown", van.id, van.label, landscaping);
    const broken = resolveEvent(raised, lastEvent(raised)?.id ?? "", "standard", landscaping);
    expect(broken.assets.find(({ id }) => id === van.id)?.unavailableUntil).toBe(addDays(ready.currentDate, 12));
    expect(performContractWork(broken, landscaping).contracts[0]?.completedHours).toBe(0);
  });

  it("fait partir un salarié après son préavis", () => {
    const state = working(true);
    const employee = state.employees[0]!;
    const raised = raiseTemplateEvent(state, "employee_poached", employee.id, employee.name, config);
    const eventId = lastEvent(raised)?.id ?? "";
    expect(resolveEvent(raised, eventId, "leave", config).employees[0]?.endsOn).toBe(addDays(state.currentDate, 7));
    expect(resolveEvent(raised, eventId, "raise", config).employees[0]?.grossRate).toBe(Math.round(employee.grossRate * 1.06));
  });

  it("chiffre un redressement TVA sur le chiffre d'affaires réel", () => {
    const adjusted = raiseTemplateEvent(invoiceOf(start()), "tax_major", null, "", config);
    expect(debtOf(adjusted, "vat").amount).toBe(10_500);
    expect(debtOf(adjusted, "fine").amount).toBe(Math.round(10_500 * law.vat.underchargedVatPenaltyRate.value));
    expect(lastEvent(adjusted)?.amount).toBe(10_500 + debtOf(adjusted, "fine").amount);
  });

  it("garde un historique avec la décision prise", () => {
    const raised = raiseTemplateEvent(start(), "tax_inspection", null, "", config);
    const decided = resolveEvent(raised, lastEvent(raised)?.id ?? "", "alone", config);
    expect(eventHistory(decided, "controls")[0]).toMatchObject({ decision: "Répondre seul" });
    expect(decided.operations.scheduledEvents).toHaveLength(1);
  });

  it("ne vise que des modèles d'événement qui existent", () => {
    for (const { events } of Object.values(sectors)) {
      const ids = new Set(events.map(({ id }) => id));
      expect(ids.size).toBe(events.length);
      const effects = events.flatMap(({ onRaise, choices }) => [...onRaise, ...choices.flatMap((choice) => choice.effects)]);
      for (const effect of effects) {
        if (effect.kind === "schedule") for (const { templateId } of effect.outcomes) expect([...ids, "nothing"]).toContain(templateId);
      }
    }
    expect(sectorChoices).toHaveLength(5);
  });
});

describe("les quinze voix", () => {
  it("joue chaque message pour les événements annoncés dans le manifeste", () => {
    expect(voicemailTriggers).toHaveLength(15);
    for (const { id, eventKinds } of voicemailTriggers) {
      expect(eventKinds.length).toBeGreaterThan(0);
      const event = {
        id: "e", templateId: null, kind: eventKinds[0]!, severity: "critical", raisedOn: "2027-01-04", title: "", body: "",
        relatedEntityId: null, amount: null, choices: [], chosenOptionId: null, voicemailTriggerId: id,
      } as const;
      expect(voicemailFor(event, [event])).not.toBeNull();
    }
  });

  it("sont toutes déclenchées par une règle du moteur ou un aléa", () => {
    const sources = import.meta.glob<string>(["./*.ts", "!./*.test.ts"], { query: "?raw", import: "default", eager: true });
    const engine = Object.values(sources).join("\n");
    const templates = Object.values(sectors).flatMap(({ events }) => events.map((event) => event.voicemailTriggerId));
    const silent = voicemailTriggers.filter(({ id }) => !templates.includes(id) && !engine.includes(`voicemailTriggerId: "${id}"`));
    expect(silent).toEqual([]);
  });
});
