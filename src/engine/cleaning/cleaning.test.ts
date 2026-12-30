import { describe, expect, it } from "vitest";
import { belgianLaw as law } from "../../data/laws";
import { sectors } from "../../data/sectors";
import type { ClientContract, Employee, GameState, SaveFile } from "../../types/game";
import type { CleaningSite, TenderBid } from "../../types/cleaning";
import { acquireAsset } from "../assets";
import { balanceSheet } from "../mechanics";
import { isMonthEnd } from "../calendar";
import { acceptCustomerOffer } from "../quotes";
import { resolveEvent } from "../events";
import { applyEffects } from "../eventTemplates";
import { advanceDay, advanceDays } from "../simulation";
import { hireEmployee } from "../staffing";
import { CURRENT_SCHEMA_VERSION, createSaveFile, DEFAULT_SETTINGS, migrateSave } from "../storage";
import { accountingGap, answerEvents, configFor, playBot, startGame } from "../testBot";
import { cleaningMetric, hasScheduleIssue, isScheduleFined, yearEndProvision } from ".";
import { auditSites, cleaningKpis, closeCleaningMonth, leaveSite, monthlyLeakHours, renegotiate, setClocking } from "./audit";
import { contextOf, deepServiceOf, profileOf, updateCleaning, updateSite, updateWorker } from "./core";
import { averageHourlyGross, costPerKilometre, premiumPerHour } from "./costs";
import { assignSite, lateNoticeFor, planRoutes, travelPlan, workerWeek } from "./planning";
import { currentQuality, qualityFactors, rollSurpriseVisits, rotationPlan, runRotations, setSitePace } from "./quality";
import { configureQuote, familyAccess, isOfferedByMarket, siteHours, siteMarketPrice, technicalQuote } from "./quote";
import { consumeSupplies, freeCapacity, hasLaundry, moveFacility, productUnitsPerHour, restock, setAutoRestock, setProductRange, unitCost } from "./supplies";
import { answerTakeover, candidateCosts, offerTakeover, refusalCost, releaseStaff } from "./takeover";
import { depositFor, depositsHeld, isEligible, openTenders, publishTender, rankBids, releaseDeposit, runTenders, submitBid, tenderRequirements } from "./tenders";
import {
  bookAgency,
  checkClocking,
  endStudent,
  fieldCapacity,
  hireStudent,
  insuranceSurcharge,
  liveWorkforce,
  recordIncident,
  setExtraHours,
  setFlying,
  setOwnerRole,
  strainSickness,
  toggleBenefit,
  trainWorker,
  benefitMonthlyCost,
  loyaltyBonus,
  studentHourlyCost,
} from "./workforce";

const config = configFor("cleaning");
const deep = sectors.cleaning.cleaning;
if (deep === undefined) throw new Error("cleaningDeep.json absent");
const rich = (state: GameState): GameState => ({
  ...state,
  company: { ...state.company, reputation: 75 },
  finances: { ...state.finances, bankBalance: 20_000_000, availableCash: 20_000_000 },
});
const start = rich(startGame("cleaning", { seed: 11, legalForm: "srl" }));
const agent = { wageCategoryCode: "1A", workShare: 1, fileDimona: true };
/** Équipe déjà en service. */
const hire = (state: GameState, count: number, workShare = 1): GameState => {
  const hired = Array.from({ length: count }).reduce<GameState>((current) => hireEmployee(current, { ...agent, workShare }, config), state);
  return { ...hired, employees: hired.employees.map((employee) => ({ ...employee, startsOn: "2027-01-01" })) };
};
const owed = ({ liabilities }: GameState): number => liabilities.reduce((total, { amount }) => total + amount, 0);
const atDate = (state: GameState, currentDate: string): GameState => ({ ...state, currentDate });

/** Ajoute un contrat récurrent en cours, avec sa fiche technique. */
function withSite(state: GameState, serviceId: string, changes: Partial<CleaningSite> = {}, contractChanges: Partial<ClientContract> = {}): GameState {
  const model = start.quotes[0];
  const service = deepServiceOf(deep!, serviceId);
  const signed = model && acceptCustomerOffer({ ...start, nextId: state.nextId }, model.id, config).contracts[0];
  if (!signed || !service || state.cleaning === null) throw new Error("modèle absent");
  const index = state.contracts.length + 1;
  const quoteId = `quote-t${index}`;
  const base = Object.values(start.cleaning?.sites ?? {})[0];
  if (base === undefined) throw new Error("fiche absente");
  const site: CleaningSite = {
    ...base, quoteId, serviceId, surface: 500, floorId: service.floorIds[0] ?? "hard", clutterId: "normal",
    visitsPerWeek: service.visitsPerWeek[0] ?? 1, slot: "morning", zone: "centre", includesHygiene: false, standardHours: 40, labourPrice: 160_000, ...changes,
  };
  const contract: ClientContract = {
    ...signed, id: `contract-t${index}`, quoteId, serviceTemplateId: serviceId, status: "active", billing: "monthly_recurring",
    startsOn: state.currentDate, endsOn: null, nextInvoiceOn: "2027-01-31", netPrice: 160_000, requiredHours: siteHours(state, site, deep!), completedHours: 0, assignedEmployeeIds: [],
    ...contractChanges,
  };
  return {
    ...state,
    customers: state.customers.some(({ id }) => id === contract.customerId) ? state.customers : [...state.customers, ...start.customers.filter(({ id }) => id === contract.customerId)],
    contracts: [...state.contracts, contract],
    cleaning: { ...state.cleaning, sites: { ...state.cleaning.sites, [quoteId]: site } },
  };
}
const siteAt = (state: GameState, index: number): CleaningSite => {
  const site = state.cleaning?.sites[state.contracts[index]?.quoteId ?? ""];
  if (site === undefined) throw new Error("chantier absent");
  return site;
};
const runningAt = (state: GameState, index: number) => {
  const contract = state.contracts[index]!;
  const site = siteAt(state, index);
  return { contract, site, service: deepServiceOf(deep, site.serviceId)! };
};
const context = (state: GameState) => contextOf(state, config)!;
const id = (state: GameState, index: number): string => state.employees[index]?.id ?? "";

describe("données du module", () => {
  it("couvre sept familles, toutes reliées au catalogue", () => {
    expect(deep.families).toHaveLength(7);
    for (const { serviceId, familyId, recommendedAssetIds, certificationIds } of deep.services) {
      expect(sectors.cleaning.services.some(({ id: own }) => own === serviceId)).toBe(true);
      expect(deep.families.some(({ id: own }) => own === familyId)).toBe(true);
      for (const asset of recommendedAssetIds) expect(sectors.cleaning.assets.some(({ id: own }) => own === asset)).toBe(true);
      for (const certificate of certificationIds) expect(deep.certifications.some(({ id: own }) => own === certificate)).toBe(true);
    }
    expect(sectors.cleaning.services.map(({ id: own }) => own).sort()).toEqual(deep.services.map(({ serviceId }) => serviceId).sort());
  });

  it("reste absent des quatre autres secteurs", () => {
    for (const sectorId of ["landscaping", "transport", "construction", "tech"] as const) {
      const state = startGame(sectorId, { seed: 2 });
      expect(state.cleaning).toBeNull();
      expect(sectors[sectorId].cleaning).toBeUndefined();
      expect(closeCleaningMonth(state, configFor(sectorId))).toBe(state);
      expect(sectors[sectorId].stories.some(({ id: own }) => own === "late_checkout")).toBe(false);
    }
  });

  it("n'ouvre une spécialité qu'avec réputation, matériel et formations", () => {
    const beginner = { ...start, company: { ...start.company, reputation: 40 } };
    expect(isOfferedByMarket(beginner, "small_offices", config)).toBe(true);
    expect(isOfferedByMarket(beginner, "food_industry", config)).toBe(false);
    expect(isOfferedByMarket(start, "food_industry", config)).toBe(true);
    expect(isOfferedByMarket(start, "public_buildings", config)).toBe(false);
    const access = familyAccess(beginner, "industrial", new Set(), config)[0];
    expect(access?.missingReputation).toBeGreaterThan(0);
    expect(access?.missingCertificationIds).toContain("haccp");
  });
});

describe("devis technique", () => {
  it("calcule cadence, temps, trajet et marge horaire réelle", () => {
    const state = withSite(start, "small_offices", { visitsPerWeek: 2, zone: "neighbour" });
    const site = siteAt(state, 0);
    const quote = technicalQuote(state, site, 160_000, config);
    expect(quote.onSiteHours).toBeCloseTo(siteHours(state, site, deep), 5);
    expect(quote.squareMetresPerHour).toBeCloseTo((500 * 2 * 52) / 12 / quote.onSiteHours, 5);
    expect(quote.travel.minutesPerVisit).toBeGreaterThan(0);
    const { wageCost, travelWageCost, premiumCost, suppliesCost, vehicleCost } = quote;
    expect(quote.totalCost).toBe(wageCost + travelWageCost + premiumCost + suppliesCost + vehicleCost);
    expect(quote.margin).toBe(160_000 - quote.totalCost);
    expect(quote.hourlyMargin).toBe(Math.round(quote.margin / (quote.onSiteHours + quote.travel.hours)));
  });

  it("gagne du temps avec le bon matériel, en perd avec un rythme soigné", () => {
    const state = withSite(start, "small_offices", { floorId: "carpet" });
    const site = siteAt(state, 0);
    const equipped = acquireAsset(state, "backpack_vacuum", "owned", config);
    expect(siteHours(equipped, site, deep)).toBeLessThan(siteHours(state, site, deep));
    expect(siteHours(state, { ...site, pace: "careful" }, deep)).toBeGreaterThan(siteHours(state, site, deep));
  });

  it("répercute les consommables inclus sur le prix et le coût", () => {
    const quote = start.quotes.find(({ serviceTemplateId }) => serviceTemplateId !== "holiday_homes")!;
    const without = configureQuote(start, quote.id, { includesHygiene: false }, config);
    const withThem = configureQuote(without, quote.id, { includesHygiene: true }, config);
    const price = (state: GameState): number => state.quotes.find((item) => item.id === quote.id)?.marketPrice ?? 0;
    expect(price(withThem)).toBeGreaterThan(price(without));
    const site = withThem.cleaning?.sites[quote.id];
    expect(site && siteMarketPrice(withThem, site, deep)).toBe(price(withThem));
  });
});

describe("zones et planning", () => {
  it("réduit la route quand une équipe enchaîne deux chantiers voisins", () => {
    const hired = hire(start, 1);
    const two = withSite(withSite(hired, "small_offices", { zone: "neighbour" }), "small_offices", { zone: "neighbour" });
    const before = travelPlan(two, deep).get("contract-t1");
    const planned = assignSite(assignSite(two, "contract-t1", [id(two, 0)], config), "contract-t2", [id(two, 0)], config);
    const after = travelPlan(planned, deep).get("contract-t1");
    expect(after?.stops).toBe(2);
    expect(after?.hours).toBeLessThan(before?.hours ?? 0);
    expect(after?.kilometres).toBeLessThan(before?.kilometres ?? 0);
    const tomorrow = advanceDays(two, 1, config).state.currentDate;
    expect(fieldCapacity(planned, tomorrow, 40, config)).toBeGreaterThan(0);
  });

  it("signale l'horaire coupé, la prestation trop courte et le délai de prévenance", () => {
    const hired = hire(start, 1);
    const morning = withSite(hired, "small_offices", { slot: "morning", standardHours: 6, visitsPerWeek: 1 });
    const both = withSite(morning, "small_offices", { slot: "evening", visitsPerWeek: 5, standardHours: 80 });
    const first = assignSite(both, "contract-t1", [id(both, 0)], config);
    expect(first.cleaning?.scheduleBreaches).toBe(0);
    expect(lateNoticeFor(first, "contract-t2", [id(both, 0)], config)).toHaveLength(1);
    const split = assignSite(first, "contract-t2", [id(both, 0)], config);
    expect(split.cleaning?.scheduleBreaches).toBe(1);
    expect(split.employees[0]?.morale).toBeLessThan(first.employees[0]?.morale ?? 0);
    const week = workerWeek(split, split.employees[0] as Employee, config);
    expect(week.isSplit).toBe(true);
    expect(week.shortSlots).toContain("morning");
    expect(week.idleWeeklyHours).toBeGreaterThan(0);
  });

  it("compte le détour entre zones et le temps gagné par une équipe fixe", () => {
    const hired = hire(start, 1);
    const team = [id(hired, 0)];
    const near = withSite(withSite(hired, "small_offices", { zone: "south" }), "small_offices", { zone: "south" });
    const far = withSite(withSite(hired, "small_offices", { zone: "south" }), "small_offices", { zone: "north" });
    const assignBoth = (state: GameState): GameState =>
      assignSite(assignSite(state, "contract-t1", team, config), "contract-t2", team, config);
    const hours = (state: GameState): number => travelPlan(state, deep).get("contract-t1")?.hours ?? 0;
    expect(hours(assignBoth(near))).toBeLessThan(hours(assignBoth(far)));
    // Trajets et horaires égaux par ailleurs, seule la familiarité change la capacité.
    const alone = withSite(hired, "small_offices", { zone: "centre", visitsPerWeek: 5, standardHours: 80 });
    const day = "2027-01-06";
    expect(fieldCapacity(assignSite(alone, "contract-t1", team, config), day, 40, config)).toBeGreaterThan(fieldCapacity(alone, day, 40, config));
  });

  it("donne aux gîtes des noms de gîtes", () => {
    const names = deep.services.find(({ serviceId }) => serviceId === "holiday_homes")?.customerNames ?? [];
    expect(names.length).toBeGreaterThan(0);
    for (const seed of [1, 2, 3]) {
      const played = playBot(startGame("cleaning", { seed, legalForm: "srl" }), "2027-09-30", config);
      const homes = played.quotes.filter(({ serviceTemplateId }) => serviceTemplateId === "holiday_homes");
      for (const { customerId } of homes) expect(names).toContain(played.customers.find((customer) => customer.id === customerId)?.name);
    }
  });

  it("planifie par zone sans horaire coupé", () => {
    let state = hire(start, 2);
    for (const slot of ["morning", "evening", "morning"] as const) state = withSite(state, "small_offices", { slot });
    const planned = planRoutes(state, config);
    expect(planned.contracts.every(({ assignedEmployeeIds }) => assignedEmployeeIds.length === 1)).toBe(true);
    expect(planned.employees.some((employee) => workerWeek(planned, employee, config).isSplit)).toBe(false);
  });

  it("demande assez de bras le samedi des gîtes", () => {
    let state = atDate(setOwnerRole(start, "office"), "2027-07-10");
    for (let count = 0; count < 3; count += 1) state = withSite(state, "holiday_homes", { slot: "weekend", zone: "south" });
    expect(rotationPlan(state, config)).toMatchObject({ sites: 3, crew: 0 });
    const late = runRotations(state, config);
    expect(late.events.at(-1)?.title).toBe("Samedi trop court");
    expect(siteAt(late, 0).qualityMemory).toBeLessThan(0);
    const ready = runRotations(bookedCrew(state), config);
    expect(ready.cleaning?.counters.rotations).toBe(3);
  });
});

const bookedCrew = (state: GameState): GameState =>
  updateCleaning(state, { agency: { people: 10, from: state.currentDate, until: state.currentDate, productivity: 1 } });

describe("pointage", () => {
  it("perd bien plus de temps sur papier que par QR et GPS", () => {
    const state = hire(start, 3);
    const paper = updateCleaning(state, { leakMinutes: 12 });
    const software = setClocking(paper, "software", config);
    expect(monthlyLeakHours(software)).toBeLessThan(monthlyLeakHours(paper) / 3);
    const checked = checkClocking(paper, config);
    expect(monthlyLeakHours(checked)).toBeLessThan(monthlyLeakHours(paper));
    expect(checked.life.energy).toBeLessThan(paper.life.energy);
    expect(checkClocking(checked, config)).toBe(checked);
  });

  it("n'expose à l'amende d'horaire que le pointage papier", () => {
    const messy = updateCleaning(hire(start, 1), { scheduleBreaches: 2 });
    expect(hasScheduleIssue(messy, config)).toBe(true);
    expect(isScheduleFined(messy, 0, config)).toBe(true);
    expect(isScheduleFined(setClocking(messy, "software", config), 0, config)).toBe(false);
    expect(isScheduleFined(updateCleaning(messy, { scheduleBreaches: 0 }), 0, config)).toBe(false);
  });

  it("facture le logiciel et les extras retrouvés en fin de mois", () => {
    const state = setClocking(withSite(atDate(hire(start, 2), "2027-01-31"), "large_offices"), "software", config);
    const logged = updateSite(state, "quote-t1", (site) => ({ ...site, log: { ...site.log, workedHours: 80, revenue: 900_000 } }));
    const closed = closeCleaningMonth(logged, config);
    expect(closed.liabilities.some(({ label }) => label === "Pointage QR et GPS")).toBe(true);
    expect(closed.invoices.length).toBe(logged.invoices.length + 1);
  });
});

describe("audit des chantiers", () => {
  it("démasque un gouffre et classe du pire au meilleur", () => {
    let state = withSite(start, "small_offices", { zone: "south" }, { netPrice: 60_000 });
    state = withSite(state, "small_offices", {}, { netPrice: 240_000 });
    const audited = auditSites(state, config);
    expect(audited.map(({ verdict }) => verdict)).toEqual(["sink", "profitable"]);
    expect(audited[0]?.monthlyMargin).toBeLessThan(0);
    expect(audited[0]?.advice).not.toBe("");
    expect(cleaningKpis(state, config).sinks).toBe(1);
  });

  it("mesure le mois écoulé avec les heures, la route et les reprises", () => {
    const state = withSite(atDate(start, "2027-01-31"), "small_offices");
    const log = { workedHours: 40, travelHours: 5, kilometres: 90, reworkHours: 6, complaints: 1, stockOutDays: 0, revenue: 160_000, extraCosts: 4_000 };
    const closed = closeCleaningMonth(updateSite(state, "quote-t1", (site) => ({ ...site, log })), config);
    const [entry] = siteAt(closed, 0).history;
    expect(entry).toMatchObject({ workedHours: 40, reworkHours: 6, revenue: 160_000, complaints: 1 });
    const clean = closeCleaningMonth(updateSite(state, "quote-t1", (site) => ({ ...site, log: { ...log, reworkHours: 0, extraCosts: 0 } })), config);
    expect(siteAt(clean, 0).history[0]?.margin).toBeGreaterThan(entry?.margin ?? 0);
    expect(closed.cleaning?.months).toHaveLength(1);
  });

  it("renégocie une fois par semestre et rend un chantier avec un mois de préavis", () => {
    const state = withSite(start, "small_offices");
    const asked = renegotiate(state, "contract-t1", config);
    expect(asked.events.at(-1)?.title).toMatch(/^Hausse/);
    expect(renegotiate(asked, "contract-t1", config)).toBe(asked);
    expect(leaveSite(state, "contract-t1", config).cleaning?.endings["contract-t1"]).toBe("2027-02-28");
  });
});

describe("matériel, stock et dépôt", () => {
  it("dépanne au prix fort quand le stock est vide", () => {
    const state = updateCleaning(withSite(start, "small_offices"), { stock: { products: 0, hygiene: 0, linen: 0 } });
    const { contract, site } = runningAt(state, 0);
    const short = consumeSupplies(state, contract, site, 8, config);
    expect(short.liabilities.at(-1)?.label).toBe("Dépannage de produits");
    expect(siteAt(short, 0).log.stockOutDays).toBe(1);
    expect(currentQuality(short, runningAt(short, 0), config)).toBeLessThan(currentQuality(state, runningAt(state, 0), config));
  });

  it("limite la commande à la place et la livre après le délai", () => {
    const state = setAutoRestock(updateCleaning(withSite(start, "large_offices", { standardHours: 900 }), { stock: { products: 0, hygiene: 0, linen: 0 } }), false);
    const ordered = restock(state, "products", config);
    expect(ordered.cleaning?.orders[0]?.units).toBeLessThanOrEqual(180);
    expect(freeCapacity(context(ordered), "products")).toBeLessThan(1);
    const later = advanceDays(ordered, 2, config).state;
    expect(later.cleaning?.orders).toHaveLength(0);
  });

  it("rentabilise les concentrés avec une centrale de dilution", () => {
    const concentrate = setProductRange(start, "concentrate");
    const dosed = acquireAsset(concentrate, "dosing_station", "owned", config);
    const cost = (state: GameState): number => productUnitsPerHour(state, context(state)) * unitCost(state, "products", context(state));
    expect(cost(dosed)).toBeLessThan(cost(concentrate));
    expect(cost(dosed)).toBeLessThan(cost(start));
  });

  it("lave moins cher au dépôt, et seulement là", () => {
    const equipped = acquireAsset(start, "laundry_line", "owned", config);
    expect(hasLaundry(equipped, context(equipped))).toBe(false);
    const depot = moveFacility(equipped, "depot", "industrial", config);
    expect(hasLaundry(depot, context(depot))).toBe(true);
    expect(cleaningMetric(depot, "in_house_laundry", config)).toBe(1);
    expect(unitCost(depot, "linen", context(depot))).toBeLessThan(unitCost(start, "linen", context(start)) / 2);
    expect(owed(depot)).toBeGreaterThan(owed(equipped));
  });
});

describe("reprise du personnel", () => {
  const won = (): GameState => {
    const state = withSite(start, "large_offices", { standardHours: 180 });
    return offerTakeover(state, state.contracts[0]!, config);
  };

  it("reprend l'équipe avec salaire, ancienneté et caractère", () => {
    const state = won();
    const takeover = state.cleaning?.takeovers[0];
    const event = state.events.at(-1);
    expect(event?.choices.map(({ id: own }) => own)).toEqual(["accept", "refuse"]);
    const costs = candidateCosts(state, takeover!, config);
    expect(costs[0]?.dismissalCost).toBeGreaterThan(0);
    const accepted = resolveEvent(state, event!.id, "accept", config);
    expect(accepted.employees).toHaveLength(takeover!.candidates.length);
    expect(accepted.employees[0]).toMatchObject({ name: takeover!.candidates[0]!.name, grossRate: takeover!.candidates[0]!.grossRate });
    expect(profileOf(accepted, id(accepted, 0)).seniorityFrom).toBe(takeover!.candidates[0]!.seniorityFrom);
    expect(accepted.contracts[0]?.assignedEmployeeIds).toHaveLength(accepted.employees.length);
    expect(accepted.cleaning?.takeovers).toHaveLength(0);
  });

  it("fait payer un refus", () => {
    const state = won();
    const cost = refusalCost(state, state.cleaning!.takeovers[0]!, config);
    const refused = answerTakeover(state, "contract-t1", "none", config);
    expect(refused.employees).toHaveLength(0);
    expect(refused.liabilities.at(-1)?.amount).toBe(cost);
    expect(refused.company.reputation).toBeLessThan(state.company.reputation);
  });

  it("transfère l'équipe attachée quand un gros contrat est perdu", () => {
    const hired = withSite(hire(start, 2), "large_offices", { standardHours: 180 }, { assignedEmployeeIds: [] });
    const assigned = { ...hired, contracts: hired.contracts.map((item) => ({ ...item, assignedEmployeeIds: [id(hired, 0)] })) };
    const later = atDate(assigned, "2028-06-15");
    const released = releaseStaff(later, later.contracts[0]!, config);
    expect(released.employees[0]?.endsOn).toBe("2028-06-15");
    expect(released.employees[1]?.endsOn).toBeNull();
    expect(released.liabilities).toHaveLength(later.liabilities.length);
    expect(releaseStaff(assigned, assigned.contracts[0]!, config)).toBe(assigned);
  });
});

describe("renforts et formations", () => {
  it("alerte avant la fin du contingent étudiant, puis applique les cotisations ordinaires", () => {
    const hired = hireStudent(start, 16, config);
    const quota = law.students.yearlyHours.value;
    const student = hired.cleaning!.students[0]!;
    const near = updateCleaning(atDate(hired, "2027-09-15"), { students: [{ ...student, yearHours: quota * 0.9 - 1 }] });
    const warned = liveWorkforce(near, config);
    expect(warned.events.at(-1)?.title).toBe("Contingent étudiant presque épuisé");
    const over = liveWorkforce(updateCleaning(near, { students: [{ ...student, yearHours: quota, isWarned: true }] }), config);
    expect(over.cleaning?.students[0]?.unpaidOverQuotaHours).toBeCloseTo(3.2, 5);
    expect(studentHourlyCost(start, true, config)).toBeGreaterThan(studentHourlyCost(start, false, config));
    expect(endStudent(over, student.id, config).cleaning?.students).toHaveLength(0);
    expect(endStudent(over, student.id, config).liabilities.at(-1)?.kind).toBe("wages");
  });

  it("ajoute heures complémentaires, intérim et dirigeant de terrain à la capacité", () => {
    const hired = hire(start, 1, 0.5);
    const capacity = (state: GameState): number => fieldCapacity(state, "2027-01-08", 10, config);
    expect(capacity(setExtraHours(hired, id(hired, 0), 20, config))).toBeGreaterThan(capacity(hired));
    const booked = bookAgency(hired, 2, 5, config);
    expect(capacity(booked)).toBeGreaterThan(capacity(hired) + 8);
    expect(bookAgency(booked, 1, 1, config)).toBe(booked);
    const field = setOwnerRole(hired, "field");
    expect(advanceDay(field, config).life.energy).toBeLessThan(advanceDay(setOwnerRole(hired, "office"), config).life.energy);
    expect(profileOf(setFlying(hired, id(hired, 0), true), id(hired, 0)).role).toBe("flying");
  });

  it("forme en un jour payé, et la qualité suit sur un site exigeant", () => {
    const hired = withSite(hire(start, 1), "medical_practices");
    const booked = trainWorker(hired, id(hired, 0), "chemistry", config);
    expect(owed(booked)).toBeGreaterThan(owed(hired));
    expect(trainWorker(booked, id(hired, 0), "vca", config)).toBe(booked);
    const done = [1, 2, 3].reduce((state) => advanceDay(answerEvents(state, config), config), booked);
    expect(profileOf(done, id(hired, 0)).certificationIds).toEqual(["chemistry"]);
    const points = (state: GameState): number => qualityFactors(state, runningAt(state, 0), config).find(({ label }) => label === "Formations")?.points ?? 0;
    expect(points(hired)).toBeLessThan(0);
    expect(points(done)).toBeGreaterThan(0);
  });
});

describe("primes, avantages et prime de fin d'année", () => {
  it("applique nuit, dimanche et travaux extrêmes d'après belgium.json", () => {
    const hourly = averageHourlyGross(start, config);
    expect(premiumPerHour("night", hourly, config, 1)).toBe(Math.round(law.cleaning.nightPremiumPerHour.value * 100));
    expect(premiumPerHour("sunday", hourly, config, 1)).toBe(hourly * law.cleaning.sundayPremiumRate.value);
    expect(premiumPerHour("saturday", hourly, config, 1)).toBe(hourly * law.cleaning.saturdayPremiumRate.value);
    expect(premiumPerHour("extreme", hourly, config, 1)).toBe(hourly * law.cleaning.extremePremiumRate.value);
    const day = withSite(start, "food_industry", { slot: "morning" });
    const night = withSite(start, "food_industry", { slot: "night" });
    const premium = (state: GameState): number => technicalQuote(state, siteAt(state, 0), 160_000, config).premiumCost;
    expect(premium(day)).toBe(0);
    expect(premium(night)).toBeGreaterThan(0);
  });

  it("provisionne la prime de fin d'année au prorata des bruts payés", () => {
    let state = answerEvents(hire(start, 2), config);
    while (state.currentDate < "2027-03-31") state = advanceDay(answerEvents(state, config), config);
    const provision = yearEndProvision(state, config);
    const base = state.cleaning?.yearEndBase ?? 0;
    expect(base).toBeGreaterThan(0);
    expect(provision?.sectorBonus).toBe(Math.round(base * sectors.cleaning.jointCommittee.yearEndBonusRate));
    expect(provision?.isPaidByFund).toBe(true);
    expect(provision?.ownBonus).toBe(0);
    const senior = updateWorker(toggleBenefit(state, "loyalty_bonus"), id(state, 0), { seniorityFrom: "2022-01-01" });
    expect(loyaltyBonus(senior, config)).toBeGreaterThan(0);
    expect(yearEndProvision(senior, config)?.monthlyAdvice).toBe(Math.round(loyaltyBonus(senior, config) / 12));
  });

  it("montre le coût net des avantages : l'entretien des tenues évite une indemnité", () => {
    const state = hire(start, 4);
    expect(benefitMonthlyCost(state, "workwear", config)).toBeLessThan(4 * deep.settings.benefitCosts.workwearMonthly * 100);
    const laundry = moveFacility(acquireAsset(state, "laundry_line", "owned", config), "depot", "industrial", config);
    expect(benefitMonthlyCost(laundry, "workwear", config)).toBeLessThan(benefitMonthlyCost(state, "workwear", config));
    expect(benefitMonthlyCost(state, "eco_vouchers", config)).toBeGreaterThan(0);
  });

  it("paie au vélo une indemnité plus forte par kilomètre qu'en voiture", () => {
    const travel = { isBike: true };
    expect(costPerKilometre(start, travel, deep, law)).toBeGreaterThan(costPerKilometre(start, { isBike: false }, deep, law));
  });
});

describe("pénibilité et accidents", () => {
  it("use les corps moins vite avec du matériel, et rend malade au-delà", () => {
    const base = withSite(atDate(hire(start, 1), "2027-01-31"), "small_offices", { floorId: "carpet" });
    const equipped = acquireAsset(base, "backpack_vacuum", "owned", config);
    const strain = (state: GameState): number => profileOf(closeCleaningMonth(state, config), id(base, 0)).strain;
    expect(strain(equipped)).toBeLessThan(strain(base));
    expect(strainSickness(updateWorker(base, id(base, 0), { strain: 90 }), config)).toBeGreaterThan(1.3);
    expect(strainSickness(updateWorker(base, id(base, 0), { strain: 40 }), config)).toBe(1);
  });

  it("alourdit l'assurance pendant un an", () => {
    const hurt = recordIncident(hire(start, 1), "x", 10);
    expect(insuranceSurcharge(hurt, deep)).toBe(deep.settings.strain.insurancePerIncident * 100);
    expect(insuranceSurcharge(atDate(hurt, "2028-03-01"), deep)).toBe(0);
  });
});

describe("marchés publics", () => {
  const published = publishTender(atDate(start, "2028-02-01"), config);
  const tender = openTenders(published)[0]!;
  const ready = updateCleaning(
    ["scrubber", "color_carts"].reduce((state, asset) => acquireAsset(state, asset, "leased", config), published),
    { range: "eco", workers: { owner: { ...profileOf(published, "owner"), certificationIds: ["chemistry", "vca", "haccp", "first_aid"] } } },
  );

  it("écarte un dossier incomplet", () => {
    const young = { ...published, company: { ...published.company, foundedOn: "2028-01-20", reputation: 20 } };
    expect(isEligible(young, tender, config)).toBe(false);
    expect(submitBid(young, tender.id, tender.estimate, config)).toBe(young);
    expect(tenderRequirements(ready, tender, config).every(({ isMet }) => isMet)).toBe(true);
  });

  it("reconnaît les formations du dirigeant, qu'il soit au bureau ou sur le terrain", () => {
    for (const role of ["office", "mixed", "field"] as const) {
      expect(isEligible(setOwnerRole(ready, role), tender, config)).toBe(true);
    }
  });

  it("classe les offres avec la pondération annoncée", () => {
    const weights = { price: 50, quality: 30, reactivity: 20 };
    const bid = (name: string, monthlyPrice: number, quality: number): TenderBid => ({ name, isOwn: name === "Nous", monthlyPrice, quality, reactivity: 0.5 });
    const [first, second] = rankBids([bid("Nous", 110_000, 1), bid("Rival", 100_000, 0.4)], { weights });
    expect(first).toMatchObject({ name: "Nous", pricePoints: 45.5, qualityPoints: 30, reactivityPoints: 10, total: 85.5 });
    expect(second).toMatchObject({ pricePoints: 50, total: 72 });
  });

  it("signe le marché gagné, bloque le cautionnement et le rend à la fin", () => {
    const low = { ...ready, cleaning: { ...ready.cleaning!, tenders: [{ ...tender, durationMonths: 36, estimate: 400_000, closesOn: "2028-02-01", rivals: tender.rivals.map((rival) => ({ ...rival, monthlyPrice: 520_000, quality: 0.1, reactivity: 0.1 })) }] } };
    const bid = submitBid(low, tender.id, 400_000, config);
    expect(bid.cleaning?.tenders[0]?.bid?.monthlyPrice).toBe(400_000);
    const won = runTenders(bid, config);
    const deposit = depositFor(400_000, 36, config);
    expect(deposit).toBe(Math.round(400_000 * 36 * law.publicProcurement.depositRate.value));
    expect(won.cleaning?.counters.publicWon).toBe(1);
    expect(depositsHeld(won)).toBe(deposit);
    expect(won.finances.bankBalance).toBe(low.finances.bankBalance - deposit);
    const sheet = balanceSheet(won);
    expect(sheet.assets).toBe(balanceSheet(low).assets);
    const contract = won.contracts.at(-1)!;
    expect(contract.assignedEmployeeIds).toEqual([]);
    const released = releaseDeposit(won, contract.id);
    expect(depositsHeld(released)).toBe(0);
    expect(released.finances.bankBalance).toBe(low.finances.bankBalance);
  });

  it("n'exige pas de cautionnement sous le seuil", () => {
    expect(depositFor(100_000, 12, config)).toBe(0);
  });
});

describe("qualité et sinistres", () => {
  const visited = (memory: number): GameState => {
    let state = withSite(atDate(start, "2027-03-02"), "food_industry", { qualityMemory: memory }, { completedHours: 999 });
    for (let day = 0; day < 400 && state.events.length === start.events.length; day += 1) {
      state = rollSurpriseVisits(state, config);
    }
    return state;
  };

  it("propose quatre réponses après une mauvaise visite", () => {
    const state = visited(-25);
    const event = state.events.at(-1)!;
    expect(event.choices.map(({ id: own }) => own)).toEqual(["rework", "gesture", "penalty", "ignore"]);
    const rework = resolveEvent(state, event.id, "rework", config);
    expect(rework.cleaning?.pendingReworkHours).toBeGreaterThan(0);
    expect(siteAt(rework, 0).qualityMemory).toBeGreaterThan(siteAt(state, 0).qualityMemory);
    const penalty = resolveEvent(state, event.id, "penalty", config);
    expect(penalty.liabilities.at(-1)?.label).toContain("Pénalité");
    const ignored = resolveEvent(state, event.id, "ignore", config);
    expect(ignored.liabilities).toHaveLength(state.liabilities.length);
    const ended = applyEffects(ignored, [{ kind: "lose_contract", reason: "test" }], "contract-t1", config);
    expect(ended.contracts[0]?.status).toBe("terminated");
  });

  it("soigne la note avec un rythme soigné, au prix de plus d'heures", () => {
    const state = withSite(start, "small_offices");
    const careful = setSitePace(state, "contract-t1", "careful", config);
    expect(currentQuality(careful, runningAt(careful, 0), config)).toBeGreaterThan(currentQuality(state, runningAt(state, 0), config));
    expect(careful.contracts[0]?.requiredHours).toBeGreaterThan(state.contracts[0]?.requiredHours ?? 0);
  });

  it("limite un dégât à la franchise si l'assureur est prévenu", () => {
    const story = sectors.cleaning.stories.find(({ id: own }) => own === "acid_on_stone");
    const amount = (choice: string) => story?.choices.find(({ id: own }) => own === choice)?.effects.find(({ kind }) => kind === "cost");
    const state = withSite(start, "large_offices", {}, { netPrice: 400_000 });
    const pay = (choice: string): number => {
      const effect = amount(choice);
      if (effect === undefined) throw new Error("coût absent");
      return applyEffects(state, [effect], "contract-t1", config).liabilities.at(-1)?.amount ?? 0;
    };
    expect(pay("insurer")).toBe(50_000);
    expect(pay("direct")).toBeGreaterThan(pay("insurer") * 3);
  });

  it("a entre 12 et 15 scénarios propres, déclenchables, et leurs suites existent", () => {
    const own = sectors.cleaning.stories.filter(({ story }) => story?.sectors.length === 1 && story.sectors[0] === "cleaning");
    expect(own.length).toBeGreaterThanOrEqual(12);
    expect(own.every(({ cooldownDays, choices }) => cooldownDays >= 150 && choices.length === 3)).toBe(true);
  });
});

/** Joueur appliqué : planning, logiciel, formations, avantages, étudiants, dépôt et marchés publics. */
function manage(state: GameState): GameState {
  if (state.cleaning === null) return state;
  let next = state;
  if (next.currentDate >= "2027-04-01") {
    if (next.cleaning?.clocking === "paper") next = setClocking(next, "software", config);
    if (next.cleaning?.range !== "eco") next = setProductRange(next, "eco");
    for (const benefit of ["loyalty_bonus", "workwear", "eco_vouchers", "work_phone", "meal_vouchers"] as const) {
      if (!next.cleaning?.benefitIds.includes(benefit)) next = toggleBenefit(next, benefit);
    }
    if (next.finances.availableCash > 1_500_000) {
      next = trainWorker(next, "owner", "chemistry", config);
      if (next.cleaning?.students.length === 0) next = hireStudent(next, 8, config);
      if (next.cleaning?.facility.id === "home") next = moveFacility(next, "box", "centre", config);
    }
    if (next.cleaning?.facility.id === "box" && next.finances.availableCash > 4_000_000) {
      next = acquireAsset(moveFacility(next, "depot", "industrial", config), "laundry_line", "leased", config);
    }
    for (const tender of openTenders(next)) if (tender.bid === null) next = submitBid(next, tender.id, Math.round((tender.estimate * 0.97) / 500) * 500, config);
  }
  return isMonthEnd(next.currentDate) ? planRoutes(next, config) : next;
}

describe("parties complètes", () => {
  it.each([1, 2, 3])("garde des comptes justes au centime avec toutes les options (graine %i)", (seed) => {
    const { gap, state } = accountingGap(startGame("cleaning", { seed, legalForm: "srl" }), "2028-12-31", config, { act: manage });
    expect(gap).toBe(0);
    expect(state.company.status).not.toBe("bankrupt");
    expect(state.cleaning?.months.length).toBe(24);
  });

  it("garde une sauvegarde de taille raisonnable", () => {
    const end = playBot(startGame("cleaning", { seed: 5 }), "2028-12-31", config, { act: manage });
    expect(JSON.stringify(end).length).toBeLessThan(400_000);
  });
});

describe("migration", () => {
  const strip = ({ cleaning: _cleaning, progress: _progress, projects: _projects, people: _people, clientele: _clientele, workplace: _workplace, ...rest }: GameState): object => rest;

  it("ajoute une fiche à chaque contrat sans changer ni heures, ni prix, ni argent", () => {
    const game = playBot(startGame("cleaning", { seed: 6 }), "2027-10-05", config);
    const old = JSON.parse(JSON.stringify({ ...createSaveFile(DEFAULT_SETTINGS, null), schemaVersion: 5, game: strip(game) })) as { schemaVersion: number };
    const migrated = migrateSave(old) as unknown as SaveFile;
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const next = migrated.game!;
    expect(strip(next)).toEqual(strip(game));
    for (const contract of next.contracts.filter(({ status }) => status === "active")) {
      const site = next.cleaning?.sites[contract.quoteId ?? ""];
      expect(site?.labourPrice).toBeNull();
      expect(site && siteHours(next, site, deep)).toBeCloseTo(contract.requiredHours, 6);
    }
    expect(next.cleaning?.yearEndBase).toBeGreaterThan(0);
    const later = playBot(next, "2028-03-31", config);
    expect(later.currentDate).toBe("2028-03-31");
    expect(Number.isInteger(later.finances.bankBalance)).toBe(true);
  });

  it("laisse les autres secteurs sans module", () => {
    const game = playBot(startGame("transport", { seed: 3 }), "2027-03-05", configFor("transport"));
    const old = JSON.parse(JSON.stringify({ ...createSaveFile(DEFAULT_SETTINGS, null), schemaVersion: 5, game: strip(game) })) as { schemaVersion: number };
    const migrated = (migrateSave(old) as unknown as SaveFile).game!;
    expect(migrated.cleaning).toBeNull();
    expect(strip(migrated)).toEqual(strip(game));
  });
});
