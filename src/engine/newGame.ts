import type { Cents, Company, GameState, IsoDate, LawConfig, LegalForm, Region, SectorId } from "../types/game";
import { toCents } from "./money";
import { emptyFiscalYear, postToBank, recordExpense, refreshCashPosition } from "./simulation";

export interface NewGameOptions {
  readonly companyName: string;
  readonly legalForm: LegalForm;
  readonly region: Region;
  readonly sectorId: SectorId;
  readonly startDate: IsoDate;
  readonly startingEquity: Cents;
  readonly seed: number;
}

export function createNewGame(options: NewGameOptions, law: LawConfig): GameState {
  const { bceRegistrationCost, vatActivationCost, srlTotalCost } = law.incorporation;
  const legalFormCost = options.legalForm === "srl" ? srlTotalCost.value : 0;
  const setupCost = toCents(bceRegistrationCost.value + vatActivationCost.value + legalFormCost);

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
  };

  const empty: GameState = {
    currentDate: options.startDate,
    dayNumber: 1,
    rngState: options.seed >>> 0,
    nextId: 1,
    weather: "clear",
    company,
    finances: {
      bankBalance: 0,
      overdraftLimit: 0,
      overdraftSince: null,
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
  };

  const funded = postToBank(empty, "equity", options.startingEquity, "Apport de départ");
  const paid = postToBank(funded, "incorporation", -setupCost, "Frais de constitution");
  return refreshCashPosition(recordExpense(paid, setupCost));
}
