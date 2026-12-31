/** Conformité des cinq secteurs et règles propres à chacun. */
import { describe, expect, it } from "vitest";
import { voiceManifest, voicemailTriggers } from "../data/audioManifest";
import { belgianLaw as law } from "../data/laws";
import { sectorChoices } from "../data/sectors";
import type { ClientContract, Customer, GameState, Quote, SectorId } from "../types/game";
import { acquireAsset } from "./assets";
import { computePayrollRun, doubleHolidayPay } from "./belgianPayroll";
import {
  issueInvoices,
  legalVatTreatment,
  monthlyTargetHours,
  openOpportunities,
  performContractWork,
  serviceOf,
  weeklyHoursIfSigned,
  winContract,
  workload,
} from "./contracts";
import { acceptanceProbability, sendQuote } from "./quotes";
import { checkDrivingTime, inspectCompany, resolveEvent } from "./events";
import {
  mechanicOf,
  acquirePermit,
  applyChurn,
  directCosts,
  drivingTime,
  exceedsFinancialCapacity,
  hasPermit,
  missingPermits,
  nextDoubleHolidayPay,
  permitObstacle,
  recurringRevenue,
  researchExemption,
  setPolicy,
} from "./mechanics";
import { sumCents, toCents } from "./money";
import { runPayroll } from "./simulation";
import { hireEmployee, isAtWork } from "./staffing";
import { hireSubcontractor, performSubcontractWork, receiveSubcontractorInvoices } from "./subcontracting";
import { legalSubcontractorPayment } from "./subcontractorPayment";
import { accountingGap, configFor, startGame, type StartOptions } from "./testBot";
import { voicemailFor } from "./voicemail";
import { rollWeather } from "./weather";

const ALL_IDS: readonly SectorId[] = ["cleaning", "landscaping", "transport", "construction", "tech"];
const withCash = (state: GameState, euros = 500_000): GameState => ({
  ...state,
  finances: { ...state.finances, bankBalance: toCents(euros), availableCash: toCents(euros) },
});
const rich = (sectorId: SectorId, options: StartOptions = { seed: 1 }): GameState => withCash(startGame(sectorId, options));

/** Signe un contrat précis avec un client précis, sans passer par le hasard du marché. */
function sign(
  state: GameState,
  sectorId: SectorId,
  serviceId: string,
  customer: Partial<Customer> = {},
  quote: Partial<Quote> = {},
): { readonly state: GameState; readonly contract: ClientContract } {
  const config = configFor(sectorId);
  const [draft] = state.quotes;
  const baseCustomer = state.customers.find(({ id }) => id === draft?.customerId);
  if (draft === undefined || baseCustomer === undefined) throw new Error("Aucune demande au départ");
  const signed = winContract(
    { ...state, customers: [{ ...baseCustomer, ...customer }] },
    {
      ...draft,
      serviceTemplateId: serviceId,
      netPrice: 1_000_000,
      labourHours: 100,
      vatTreatment: "standard_21",
      ...quote,
    },
    config,
  );
  const contract = signed.contracts.at(-1);
  if (contract === undefined) throw new Error("Contrat non signé");
  return { state: signed, contract };
}

const finish = (state: GameState, contract: ClientContract): GameState => ({
  ...state,
  contracts: state.contracts.map((item) =>
    item.id === contract.id
      ? { ...item, status: "active", completedHours: item.requiredHours, nextInvoiceOn: state.currentDate }
      : item,
  ),
});

const hired = (state: GameState, sectorId: SectorId, wageCategoryCode: string, startsOn = "2027-01-04"): GameState => {
  const next = hireEmployee(state, { wageCategoryCode, workShare: 1, fileDimona: true }, configFor(sectorId));
  return { ...next, employees: next.employees.map((employee) => ({ ...employee, startsOn })) };
};

describe("fichiers des secteurs", () => {
  it("propose les cinq secteurs", () => {
    expect(sectorChoices.map(({ id }) => id).sort()).toEqual([...ALL_IDS].sort());
  });

  it.each(ALL_IDS)("%s : références, saisons et montants cohérents", (sectorId) => {
    const { sector } = configFor(sectorId);
    expect(sector.id).toBe(sectorId);
    const assetIds = sector.assets.map(({ id }) => id);
    const permitIds = sector.permits.map(({ id }) => id);
    const eventIds = sector.events.map(({ id }) => id);
    const triggerIds = voicemailTriggers.map(({ id }) => id as string);
    for (const ids of [assetIds, permitIds, eventIds, sector.services.map(({ id }) => id)]) {
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(sector.seasonality).toHaveLength(12);
    expect(sector.startingCapital.minimum).toBeLessThanOrEqual(sector.startingCapital.recommended);
    expect(assetIds).toEqual(expect.arrayContaining(sector.market.startingAssets.map(({ templateId }) => templateId)));

    for (const service of sector.services) {
      expect(assetIds).toEqual(expect.arrayContaining([...service.requiredAssetTemplateIds]));
      expect(permitIds).toEqual(expect.arrayContaining([...service.requiredPermitIds]));
      expect(service.marketPrice.min).toBeLessThan(service.marketPrice.max);
      expect(service.labourHours.min).toBeLessThan(service.labourHours.max);
      expect(service.billing === "one_off").toBe(service.durationDays !== null);
      for (const kind of service.customerKinds) expect(sector.market.customerNames[kind].length).toBeGreaterThan(0);
      if (service.monthlyActivity !== null) {
        expect(service.monthlyActivity).toHaveLength(12);
        expect(service.monthlyActivity.reduce((a, b) => a + b, 0) / 12).toBeCloseTo(1, 1);
      }
    }
    for (const event of sector.events) {
      if (event.voicemailTriggerId !== null) expect(triggerIds).toContain(event.voicemailTriggerId);
    }
    for (const mechanic of sector.mechanics) {
      if ("eventTemplateId" in mechanic) expect(eventIds).toContain(mechanic.eventTemplateId);
      if ("permitId" in mechanic) expect(permitIds).toContain(mechanic.permitId);
    }
    const startServices = sector.services.filter(
      ({ requiredAssetTemplateIds, requiredPermitIds }) =>
        requiredPermitIds.length === 0 &&
        requiredAssetTemplateIds.every((id) => sector.market.startingAssets.some(({ templateId }) => templateId === id)),
    );
    expect(startServices.length).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ["cleaning", "121", "blue_collar"],
    ["landscaping", "145.04", "blue_collar"],
    ["transport", "140.03", "blue_collar"],
    ["construction", "124", "blue_collar"],
    ["tech", "200", "white_collar"],
  ] as const)("%s dépend de la CP %s", (sectorId, code, workerStatus) => {
    expect(configFor(sectorId).sector.jointCommittee).toMatchObject({ code, workerStatus });
  });
});

describe("partie complète", () => {
  it.each(ALL_IDS)("%s : comptes justes au centime dans les deux formes juridiques", (sectorId) => {
    for (const legalForm of ["sole_proprietor", "srl"] as const) {
      const { gap, state } = accountingGap(startGame(sectorId, { seed: 7, legalForm }), "2028-12-31", configFor(sectorId));
      expect(gap).toBe(0);
      expect(state.finances.closedFiscalYears).toHaveLength(2);
    }
  }, 30_000);

  it.each(ALL_IDS)("%s : un joueur prudent gagne de l'argent en moyenne sur cinq parties", (sectorId) => {
    const profits = [1, 2, 3, 4, 5].flatMap((seed) =>
      accountingGap(startGame(sectorId, { seed }), "2028-12-31", configFor(sectorId)).state.finances.closedFiscalYears.map(
        ({ profitBeforeTax }) => profitBeforeTax,
      ),
    );
    expect(sumCents(profits) / profits.length).toBeGreaterThan(toCents(10_000));
  }, 30_000);
});

describe("chômage temporaire intempéries (CP 145.04 et 124)", () => {
  const stormy = (sectorId: SectorId, isPolicyOn: boolean): GameState => {
    const service = sectorId === "landscaping" ? "hedges_pruning" : "facade";
    const code = configFor(sectorId).sector.jointCommittee.wageCategories[0]?.code ?? "";
    const { state } = sign(hired(rich(sectorId), sectorId, code), sectorId, service);
    const monday = "2027-01-11";
    return setPolicy(
      {
        ...state,
        currentDate: monday,
        weather: "frost",
        operations: { ...state.operations, weatherUntil: monday },
        contracts: state.contracts.map((contract) => ({ ...contract, startsOn: monday })),
      },
      "weatherUnemployment",
      isPolicyOn,
    );
  };

  it.each(["landscaping", "construction"] as const)("%s : l'équipe est au chômage et coûte moins", (sectorId) => {
    const config = configFor(sectorId);
    const paid = rollWeather(stormy(sectorId, false), config);
    const stopped = rollWeather(stormy(sectorId, true), config);
    expect(paid.employees[0]?.weatherDays).toEqual([]);
    expect(stopped.employees[0]?.weatherDays).toEqual(["2027-01-11"]);
    expect(stopped.employees.some((employee) => isAtWork(employee, "2027-01-11"))).toBe(false);

    const payslipOf = ({ employees }: GameState) =>
      computePayrollRun(employees, "2027-01-31", config.sector.jointCommittee, law).payslips[0];
    const supplement = toCents(law.temporaryUnemployment.weatherEmployerDailySupplement.value);
    expect(payslipOf(stopped)?.gross).toBeLessThan(payslipOf(paid)?.gross ?? 0);
    expect(payslipOf(paid)?.employerCost ?? 0).toBeGreaterThan((payslipOf(stopped)?.employerCost ?? 0) + supplement);
  });

  it("vide les jours d'intempéries après la paie", () => {
    const config = configFor("landscaping");
    const stopped = rollWeather(stormy("landscaping", true), config);
    expect(runPayroll({ ...stopped, currentDate: "2027-01-31" }, config).employees[0]?.weatherDays).toEqual([]);
  });

  it("arrête le travail extérieur, pas le travail intérieur", () => {
    const config = configFor("construction");
    const outdoor = performContractWork(stormy("construction", false), config);
    const clear = performContractWork({ ...stormy("construction", false), weather: "clear" }, config);
    expect(outdoor.contracts[0]?.completedHours).toBeLessThan((clear.contracts[0]?.completedHours ?? 0) * 0.2);
    const indoorStart = stormy("construction", false);
    const indoor = performContractWork(
      { ...indoorStart, contracts: indoorStart.contracts.map((item) => ({ ...item, serviceTemplateId: "bathroom" })) },
      config,
    );
    expect(indoor.contracts[0]?.completedHours).toBe(clear.contracts[0]?.completedHours);
  });

  it("alerte le joueur, avec le message vocal du chantier", () => {
    const config = configFor("landscaping");
    let state: GameState = { ...stormy("landscaping", false), operations: { ...stormy("landscaping", false).operations, weatherUntil: null } };
    for (let tries = 0; tries < 200 && !state.events.some(({ kind }) => kind === "weather_stop"); tries += 1) {
      state = rollWeather({ ...state, operations: { ...state.operations, weatherUntil: null } }, config);
    }
    const event = state.events.find(({ kind }) => kind === "weather_stop");
    expect(event).toMatchObject({ severity: "critical" });
    expect(event && voicemailFor(event, state.events)?.voiceId).toBe("voice_worker_weather_stop_01");
    const decided = resolveEvent(state, event?.id ?? "", "unemployment", config);
    expect(decided.operations.policies.weatherUnemployment).toBe(true);
  });

  it("ne concerne pas les secteurs d'intérieur", () => {
    const state = startGame("tech", { seed: 1 });
    expect(rollWeather(state, configFor("tech"))).toBe(state);
  });
});

describe("espaces verts", () => {
  const config = configFor("landscaping");

  it("suit la saison pour les heures d'un contrat d'entretien", () => {
    const { contract } = sign(rich("landscaping"), "landscaping", "garden_care");
    const running = { ...contract, startsOn: "2027-01-01" };
    expect(monthlyTargetHours(running, "2027-06-15", config)).toBeGreaterThan(
      monthlyTargetHours(running, "2027-01-15", config) * 2.5,
    );
  });

  it("exige la phytolicence pour un marché communal", () => {
    const service = serviceOf("municipal_grounds", config);
    if (service === undefined) throw new Error("Service absent");
    const state = rich("landscaping");
    expect(missingPermits(state, service, config).map(({ id }) => id)).toEqual(["phytolicence"]);
    const licensed = acquirePermit(state, "phytolicence", config);
    expect(missingPermits(licensed, service, config)).toEqual([]);
    expect(licensed.finances.bankBalance).toBeLessThanOrEqual(state.finances.bankBalance);
  });

  it("compte le traitement des déchets verts", () => {
    const service = serviceOf("hedges_pruning", config);
    if (service === undefined) throw new Error("Service absent");
    const costs = directCosts(rich("landscaping"), service, 100_000, { kilometres: 0, wasteTonnes: 2 }, 1, config);
    expect(costs.find(({ label }) => label.includes("déchets"))?.net).toBe(toCents(150));
  });
});

describe("bâtiment", () => {
  const config = configFor("construction");
  const privateClient = { kind: "private", isVatRegistered: false } as const;
  const businessClient = { kind: "business", isVatRegistered: true } as const;

  it.each([
    ["logement de 12 ans", privateClient, 12, "renovation_6"],
    ["logement de 5 ans", privateClient, 5, "standard_21"],
    ["client assujetti", businessClient, null, "reverse_charge"],
  ] as const)("TVA légale : %s", (_label, customer, age, expected) => {
    const { state } = sign(rich("construction"), "construction", "bathroom", customer);
    const [buyer] = state.customers;
    const service = serviceOf("bathroom", config);
    if (buyer === undefined || service === undefined) throw new Error("Données absentes");
    expect(legalVatTreatment(state, buyer, service, age, config)).toBe(expected);
  });

  const invoiced = (vatTreatment: Quote["vatTreatment"], dwellingAgeYears: number): GameState => {
    const { state, contract } = sign(rich("construction"), "construction", "bathroom", privateClient, {
      vatTreatment,
      dwellingAgeYears,
    });
    return issueInvoices(finish(state, contract), config);
  };

  it("facture 6 % sur un logement de plus de dix ans, sans sanction", () => {
    const state = invoiced("renovation_6", 25);
    expect(state.invoices[0]).toMatchObject({ netAmount: 1_000_000, vatAmount: 60_000 });
    expect(state.events.some(({ kind }) => kind === "vat_error")).toBe(false);
  });

  it("met la TVA manquante et l'amende à charge du joueur si le 6 % est injustifié", () => {
    const state = invoiced("renovation_6", 4);
    expect(state.invoices[0]?.vatAmount).toBe(60_000);
    expect(state.finances.accruals.outputVat).toBe(210_000);
    expect(state.liabilities.find(({ kind }) => kind === "fine")?.amount).toBe(15_000);
  });

  it("rend un taux trop élevé moins attractif", () => {
    const [quote] = openOpportunities(startGame("construction", { seed: 2 }));
    if (quote === undefined) throw new Error("Aucune demande");
    const old: Quote = { ...quote, vatTreatment: "renovation_6" };
    const chance = (vatTreatment: Quote["vatTreatment"], depositRate = 0): number =>
      acceptanceProbability(rich("construction"), old, { ...old, vatTreatment, depositRate }, config);
    expect(chance("standard_21")).toBeLessThan(chance("renovation_6"));
    expect(chance("renovation_6", 0.3)).toBeLessThan(chance("renovation_6"));
  });

  it("refuse un acompte ou une TVA hors des choix proposés", () => {
    const state = startGame("construction", { seed: 2 });
    const [quote] = openOpportunities(state);
    if (quote === undefined) throw new Error("Aucune demande");
    expect(sendQuote(state, quote.id, { ...quote, depositRate: 0.9 }, config)).toBe(state);
    expect(sendQuote(state, quote.id, { ...quote, vatTreatment: "oss" }, config)).toBe(state);
  });

  it("facture l'acompte à la signature et le déduit à la fin", () => {
    const { state, contract } = sign(rich("construction"), "construction", "bathroom", privateClient, {
      depositRate: 0.3,
    });
    expect(state.invoices.map(({ netAmount }) => netAmount)).toEqual([300_000]);
    const done = issueInvoices(finish(state, contract), config);
    expect(done.invoices.map(({ netAmount }) => netAmount)).toEqual([300_000, 700_000]);
  });

  describe("retenue de l'article 30bis", () => {
    const withDebt = (): GameState => {
      const { state, contract } = sign(rich("construction"), "construction", "bathroom", privateClient);
      const hiredState = hireSubcontractor(state, contract.id, config);
      const indebted: GameState = {
        ...hiredState,
        currentDate: contract.startsOn,
        operations: {
          ...hiredState.operations,
          subcontracts: hiredState.operations.subcontracts.map((item) => ({
            ...item,
            netAmount: 1_000_000,
            onssDebt: 5_000_000,
            taxDebt: 5_000_000,
          })),
        },
      };
      let worked = indebted;
      for (let day = 0; day < 20; day += 1) worked = performSubcontractWork(worked, config);
      return receiveSubcontractorInvoices(worked, config);
    };

    it("retient 35 % pour l'ONSS et 15 % pour le fisc", () => {
      const [subcontract] = withDebt().operations.subcontracts;
      if (subcontract === undefined) throw new Error("Sous-traitant absent");
      expect(legalSubcontractorPayment(subcontract, config)).toMatchObject({
        onssWithheld: 350_000,
        taxWithheld: 150_000,
        paidToSubcontractor: 500_000,
      });
    });

    it("demande une décision, avec le message vocal prévu", () => {
      const state = withDebt();
      const event = state.events.find(({ kind }) => kind === "subcontractor_debt");
      expect(event).toMatchObject({ severity: "critical" });
      expect(event && voicemailFor(event, state.events)?.voiceId).toBe("voice_subcontractor_30bis_01");
    });

    it.each([
      ["withhold", 1_000_000, 0],
      ["pay_all", 1_500_000, 500_000],
    ] as const)("choix %s", (choice, total, joint) => {
      const state = withDebt();
      const event = state.events.find(({ kind }) => kind === "subcontractor_debt");
      const before = sumCents(state.liabilities.map(({ amount }) => amount));
      const settled = resolveEvent(state, event?.id ?? "", choice, config);
      expect(sumCents(settled.liabilities.map(({ amount }) => amount)) - before).toBe(total);
      expect(settled.liabilities.find(({ kind }) => kind === "fine")?.amount ?? 0).toBe(joint);
      expect(settled.operations.subcontracts[0]?.status).toBe("settled");
    });
  });

  it("sanctionne un grand chantier sans enregistrement des présences", () => {
    const { state, contract } = sign(rich("construction"), "construction", "large_site", businessClient);
    const active: GameState = { ...state, contracts: [{ ...contract, status: "active" }] };
    const inspection = config.sector.events.find(({ id }) => id === "onss_inspection");
    if (inspection === undefined) throw new Error("Contrôle absent");
    const fineOf = (game: GameState): number =>
      inspectCompany(game, inspection, 0.5, config).liabilities.find(({ kind }) => kind === "fine")?.amount ?? 0;
    expect(fineOf(active)).toBeGreaterThanOrEqual(toCents(law.compliance.presenceFineMin.value));
    expect(fineOf(setPolicy(active, "presenceRegistration", true))).toBe(0);
  });
});

describe("transport", () => {
  const config = configFor("transport");
  const regional = { kind: "business", isVatRegistered: true } as const;
  const quantities = { kilometres: 1000, wasteTonnes: 0 };

  it("compte le Viapass au-dessus de 3,5 tonnes seulement, au tarif de la région", () => {
    const state = startGame("transport", { seed: 1 });
    const tollOf = (serviceId: string): number => {
      const service = serviceOf(serviceId, config);
      if (service === undefined) throw new Error("Service absent");
      return directCosts(state, service, 100_000, quantities, 1, config).find(({ label }) => label === "Viapass")?.net ?? 0;
    };
    expect(tollOf("parcel_rounds")).toBe(0);
    const rates = law.kilometreCharge.euro6RatesPerKm.value.wallonia;
    expect(tollOf("regional_distribution")).toBe(toCents(1000 * rates.from12To32t));
    expect(tollOf("full_loads")).toBe(toCents(1000 * rates.over32t));
  });

  it("indexe la facture sur le carburant avec la clause, pas sans", () => {
    const netAfterRise = (hasClause: boolean): number => {
      const { state, contract } = sign(rich("transport"), "transport", "express", regional, {
        quantities,
        hasIndexation: hasClause,
      });
      const fuelPrice = (state.operations.fuelPrice ?? 0) * 1.2;
      const risen: GameState = { ...state, operations: { ...state.operations, fuelPrice } };
      return issueInvoices(finish(risen, contract), config).invoices[0]?.netAmount ?? 0;
    };
    expect(netAfterRise(false)).toBe(1_000_000);
    // 25 % du prix suit le carburant : +20 % de carburant donne +5 %.
    expect(netAfterRise(true)).toBe(1_050_000);
  });

  it("refuse un camion au-delà de la capacité financière", () => {
    const truck = config.sector.assets.find(({ id }) => id === "truck_12t");
    if (truck === undefined) throw new Error("Camion absent");
    const poor = withCash(startGame("transport", { seed: 1 }), 0);
    expect(exceedsFinancialCapacity(poor, truck, config)).toBe(true);
    expect(acquireAsset(poor, truck.id, "leased", config)).toBe(poor);
    expect(permitObstacle(poor, config.sector.permits[0]!, config)).toBe("financial_capacity");
    expect(acquireAsset(rich("transport"), truck.id, "leased", config).assets.map(({ templateId }) => templateId)).toContain(truck.id);
  });

  it("limite les heures au nombre de véhicules", () => {
    let state = rich("transport");
    for (let index = 0; index < 3; index += 1) state = hired(state, "transport", "1");
    const { weeklyCapacityHours } = workload(state, config);
    const equipped = acquireAsset(state, "small_van", "leased", config);
    expect(workload(equipped, config).weeklyCapacityHours).toBeGreaterThan(weeklyCapacityHours);
    expect(workload(equipped, config).fleet[0]).toMatchObject({ assetTemplateId: "small_van", count: 2 });
  });

  it("respecte les temps de conduite par défaut et risque une amende sinon", () => {
    const { state, contract } = sign(rich("transport"), "transport", "express", regional);
    const active: GameState = { ...state, contracts: [{ ...contract, status: "active" }] };
    expect(drivingTime(active, config)?.isExceeded).toBe(false);
    expect(checkDrivingTime(active, config)).toBe(active);

    let risky = setPolicy(active, "exceedDrivingTime", true);
    expect(drivingTime(risky, config)?.isExceeded).toBe(true);
    for (let day = 0; day < 400 && risky.events.every(({ kind }) => kind !== "tachograph"); day += 1) {
      risky = checkDrivingTime(risky, config);
    }
    const fine = risky.liabilities.find(({ label }) => label === "Amende tachygraphe")?.amount ?? 0;
    expect(fine).toBeGreaterThanOrEqual(toCents(law.transport.tachographFineMin.value));
    expect(fine).toBeLessThanOrEqual(toCents(law.transport.tachographFineMax.value));
  });
});

describe("agence web", () => {
  const config = configFor("tech");
  const subscribed = (count: number, quality = 70): GameState => {
    const { state, contract } = sign(rich("tech"), "tech", "maintenance", {}, { netPrice: 50_000 });
    return {
      ...state,
      currentDate: "2027-03-31",
      contracts: Array.from({ length: count }, (_, index) => ({
        ...contract,
        id: `c-${index}`,
        status: "active" as const,
        quality,
      })),
    };
  };

  it("additionne le revenu mensuel récurrent", () => {
    expect(recurringRevenue(subscribed(4))).toEqual({ monthly: 200_000, customers: 4, monthlyChurn: 0 });
  });

  it("perd environ le taux de résiliation prévu, davantage si le service est mauvais", () => {
    const lostWith = (quality: number): number => 4000 - recurringRevenue(applyChurn(subscribed(4000, quality), config)).customers;
    const expected = mechanicOf(config.sector, "recurring_revenue")?.monthlyChurn ?? 0;
    expect(lostWith(70) / 4000).toBeGreaterThan(expected * 0.8);
    expect(lostWith(70) / 4000).toBeLessThan(expected * 1.2);
    expect(lostWith(30)).toBeGreaterThan(lostWith(70) * 1.3);
    expect(recurringRevenue(applyChurn(subscribed(4000), config)).monthlyChurn).toBeGreaterThan(0);
  });

  it("indexe les salaires en janvier seulement, annoncé le 31 décembre", () => {
    const state = hired(rich("tech"), "tech", "C");
    const rate = state.employees[0]?.grossRate ?? 0;
    const rateAfter = (currentDate: string): number => runPayroll({ ...state, currentDate }, config).employees[0]?.grossRate ?? 0;
    expect(rateAfter("2027-03-31")).toBe(rate);
    expect(rateAfter("2027-12-31")).toBeGreaterThan(rate);
    const { gap: _gap, state: later } = accountingGap(startGame("tech", { seed: 3 }), "2028-01-31", config);
    expect(later.events.some(({ kind, raisedOn }) => kind === "wage_indexation" && raisedOn === "2027-12-31")).toBe(true);
  });

  it("annonce puis paie le double pécule l'année suivante", () => {
    const state = hired(rich("tech"), "tech", "C");
    const [employee] = state.employees;
    if (employee === undefined) throw new Error("Employé absent");
    const forecast = nextDoubleHolidayPay({ ...state, currentDate: "2027-06-15" }, config);
    expect(forecast?.dueOn).toBe("2028-05-31");
    expect(forecast?.amount).toBe(doubleHolidayPay(employee, 2028, config.sector.jointCommittee, law));
  });

  it("applique le guichet OSS au-delà du seuil européen", () => {
    const consumer = { kind: "private", isVatRegistered: false, countryCode: "FR" } as const;
    const { state } = sign(rich("tech"), "tech", "saas_consumers", consumer);
    const [buyer] = state.customers;
    const service = serviceOf("saas_consumers", config);
    if (buyer === undefined || service === undefined) throw new Error("Données absentes");
    expect(legalVatTreatment(state, buyer, service, null, config)).toBe("standard_21");
    const sold: GameState = { ...state, contracts: [], invoices: [] };
    const { state: big, contract } = sign(sold, "tech", "website", consumer, { netPrice: toCents(12_000) });
    const invoiced = issueInvoices(finish(big, contract), config);
    expect(legalVatTreatment(invoiced, buyer, service, null, config)).toBe("oss");
    expect(legalVatTreatment(state, { ...buyer, kind: "business", isVatRegistered: true }, service, null, config)).toBe(
      "intra_eu_reverse_charge",
    );
  });

  it("garde une part du précompte des chercheurs une fois le projet inscrit", () => {
    let state = hired(rich("tech"), "tech", "C");
    const [project] = config.sector.permits.filter(({ id }) => id === "research_project");
    if (project === undefined) throw new Error("Projet absent");
    expect(permitObstacle(state, project, config)).toBe("headcount");
    state = hired(state, "tech", "B");
    const run = computePayrollRun(state.employees, "2027-01-31", config.sector.jointCommittee, law);
    expect(researchExemption(state, run, config)).toBe(0);
    state = acquirePermit(state, project.id, config);
    expect(hasPermit(state, project.id)).toBe(true);
    // Seul le profil confirmé compte : 80 % du précompte, pour la moitié de son temps.
    expect(researchExemption(state, run, config)).toBe(Math.round((run.payslips[0]?.withholdingTax ?? 0) * 0.4));
  });
});

it("garde un fichier audio déclaré pour chaque message vocal", () => {
  expect(voicemailTriggers.flatMap(({ audioIds }) => audioIds).every((id) => id in voiceManifest)).toBe(true);
});

describe("charge annoncée avant signature", () => {
  it.each(ALL_IDS)("%s : proche de la charge réelle une fois le contrat signé", (sectorId) => {
    const config = configFor(sectorId);
    const before = rich(sectorId);
    for (const service of config.sector.services) {
      const { state, contract } = sign(before, sectorId, service.id);
      const announced = weeklyHoursIfSigned(before, { serviceTemplateId: service.id, labourHours: contract.requiredHours }, config);
      const real = workload(state, config).weeklyCommittedHours - workload(before, config).weeklyCommittedHours;
      if (service.billing === "monthly_recurring") expect(announced).toBeCloseTo(real, 5);
      else {
        // Seul le début, tiré au hasard, fait varier la charge d'une mission.
        expect(announced).toBeGreaterThan(real * 0.5);
        expect(announced).toBeLessThan(real * 2);
      }
    }
  });
});
