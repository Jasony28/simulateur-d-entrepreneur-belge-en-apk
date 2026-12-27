/** Données de test uniquement : ce ne sont pas les secteurs du jeu. */
import type { Employee, JointCommitteeConfig, SectorConfig } from "../types/game";

export const blueCollarCommittee: JointCommitteeConfig = {
  code: "124",
  label: "Ouvriers (test)",
  workerStatus: "blue_collar",
  weeklyHours: 40,
  wageCategories: [],
  indexation: { months: [1, 7], expectedAnnualRate: null },
  yearEndBonusRate: 0,
  yearEndBonusPaidBy: "sector_fund",
  extraEmployerContributionRate: 0,
  weatherUnemploymentAllowed: true,
  marketWagePremium: 0,
  minimumPartTimeShare: 0,
};

export const whiteCollarCommittee: JointCommitteeConfig = {
  ...blueCollarCommittee,
  code: "200",
  label: "Employés (test)",
  workerStatus: "white_collar",
  weeklyHours: 38,
  indexation: { months: [1], expectedAnnualRate: 0.04 },
  yearEndBonusRate: 1 / 12,
  yearEndBonusPaidBy: "employer",
  weatherUnemploymentAllowed: false,
};

export const testSector: SectorConfig = {
  id: "cleaning",
  label: "Test",
  jointCommittee: blueCollarCommittee,
  seasonality: Array<number>(12).fill(1),
  weatherSensitivity: 0,
  services: [],
  assets: [],
  permits: [],
  mechanics: [],
  events: [],
  stories: [],
  startingCapital: { recommended: 0, minimum: 0 },
  market: {
    opportunitiesPerMonth: 0,
    maxOpenOpportunities: 0,
    startingOpportunities: 0,
    opportunityValidityDays: 14,
    decisionDays: { min: 1, max: 1 },
    baseAcceptance: 1,
    priceSensitivity: 0,
    customerBudget: { min: 1, max: 1 },
    startDelayDays: { min: 1, max: 1 },
    privatePaymentTermDays: 15,
    longPaymentTermShare: 0,
    maxPaymentDelayDays: 0,
    worstDefaultRate: 0,
    ownerDailyHours: 0,
    productiveShare: 1,
    priceIndexationShare: 0,
    startingOverdraftLimit: 0,
    startingOwnerDraw: 0,
    startingAssets: [],
    fixedCosts: [],
    customerNames: { private: [], business: [], public: [], association: [] },
    workerNames: [],
  },
};

/** Ouvrier à 15 EUR/h × 40 h : 2 600 EUR brut par mois. */
export const blueCollar: Employee = {
  id: "ouvrier",
  name: "Ouvrier",
  workerStatus: "blue_collar",
  wageCategoryCode: "A",
  grossRate: 1_500,
  workShare: 1,
  startsOn: "2027-01-01",
  endsOn: null,
  dimonaFiledOn: "2026-12-30",
  firstHireRank: null,
  skill: 50,
  morale: 55,
  traits: [],
  monthlyPerk: 0,
  wageAdvance: 0,
  absence: null,
  weatherDays: [],
  holidayDaysLeft: 20,
  lastIndexedOn: null,
};

export const whiteCollar: Employee = {
  ...blueCollar,
  id: "employe",
  name: "Employé",
  workerStatus: "white_collar",
  grossRate: 350_000,
};
