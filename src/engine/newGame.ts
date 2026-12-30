import type { Cents, Company, GameState, IsoDate, LawConfig, LegalForm, Region, SectorId } from "../types/game";
import { createLife } from "./life";
import { toCents } from "./money";
import { createClientele } from "./clientele";
import { createWorkplace } from "./workplace";
import { createPeople } from "./people";
import { createProjects } from "./projects";
import { createProgress } from "./progress";
import { emptyFiscalYear, postToBank, recordExpense, refreshCashPosition } from "./state";

export interface NewGameOptions {
  readonly companyName: string;
  readonly legalForm: LegalForm;
  readonly region: Region;
  readonly sectorId: SectorId;
  readonly startDate: IsoDate;
  readonly startingEquity: Cents;
  readonly seed: number;
}

export function incorporationCost(legalForm: LegalForm, law: LawConfig): Cents {
  const { bceRegistrationCost, vatActivationCost, srlTotalCost } = law.incorporation;
  const legalFormCost = legalForm === "srl" ? srlTotalCost.value : 0;
  return toCents(bceRegistrationCost.value + vatActivationCost.value + legalFormCost);
}

export function createNewGame(options: NewGameOptions, law: LawConfig): GameState {
  const setupCost = incorporationCost(options.legalForm, law);

  const company: Company = {
    name: options.companyName,
    legalForm: options.legalForm,
    region: options.region,
    sectorId: options.sectorId,
    foundedOn: options.startDate,
    status: "active",
    startingEquity: options.startingEquity,
    ownerMonthlyDraw: 0,
    vatRegime: "quarterly",
    reputation: 50,
    judicialReorganisation: null,
    bankruptcy: null,
  };

  const empty: GameState = {
    currentDate: options.startDate,
    dayNumber: 1,
    rngState: options.seed >>> 0,
    nextId: 1,
    weather: "clear",
    wageIndexFactor: 1,
    company,
    operations: {
      policies: { weatherUnemployment: false, presenceRegistration: false, exceedDrivingTime: false },
      permits: [],
      subcontracts: [],
      weatherUntil: null,
      fuelPrice: null,
      scheduledEvents: [],
      materialShock: null,
    },
    finances: {
      bankBalance: 0,
      overdraftLimit: 0,
      overdraftSince: null,
      overdraftInterest: 0,
      creditApplication: null,
      brokenPlans: [],
      accruals: {
        outputVat: 0,
        deductibleVat: 0,
        withholdingTax: 0,
        socialSecurity: 0,
        holidayContribution: 0,
        selfEmployedContributions: 0,
        incomeTax: 0,
      },
      taxReserve: 0,
      availableCash: 0,
      daysInPaymentDefault: 0,
      monthExpenses: 0,
      monthIncomeTax: 0,
      fiscalYear: emptyFiscalYear(law),
      closedFiscalYears: [],
      taxLossCarryForward: 0,
    },
    employees: [],
    assets: [],
    customers: [],
    quotes: [],
    contracts: [],
    invoices: [],
    loans: [],
    liabilities: [],
    events: [],
    ledger: [],
    monthlyMetrics: [],
    life: createLife(options.seed, company, options.startDate, 1),
    progress: createProgress(options.seed, company),
    projects: createProjects(options.seed, options.startDate, options.startDate),
    people: createPeople(options.seed),
    clientele: createClientele(options.seed, []),
    workplace: createWorkplace(),
    cleaning: null,
  };

  const funded = postToBank(empty, "equity", options.startingEquity, "Apport de départ");
  const paid = postToBank(funded, "incorporation", -setupCost, "Frais de constitution");
  return refreshCashPosition(recordExpense(paid, setupCost));
}
