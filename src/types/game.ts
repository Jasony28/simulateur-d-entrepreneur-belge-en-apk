/**
 * Contrats de données du jeu.
 *
 * Conventions :
 * - état de partie : montants en CENTIMES entiers (`Cents`) ;
 * - fichiers de données (lois, secteurs) : montants en EUROS (`Euros`), convertis par le moteur ;
 * - taux en décimal (0.21 = 21 %) ;
 * - dates en `YYYY-MM-DD`, sans fuseau horaire ;
 * - tout l'état est sérialisable en JSON et immuable.
 */

import type { CleaningConfig, CleaningEffect, CleaningState } from "./cleaning";
import type { Progress } from "./progress";
import type { Clientele } from "./clientele";
import type { Workplace } from "./workplace";
import type { People } from "./people";
import type { Projects } from "./projects";

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export type Cents = number;
export type Euros = number;
export type Rate = number;
export type IsoDate = string;
/** Format `MM-DD`. */
export type MonthDay = string;
/** Format `YYYY-MM`. */
export type YearMonth = string;
export type EntityId = string;

export type Region = "wallonia" | "brussels" | "flanders";
export type LegalForm = "sole_proprietor" | "srl";
export type SectorId = "cleaning" | "landscaping" | "transport" | "construction" | "tech";
export type WorkerStatus = "blue_collar" | "white_collar";

// ---------------------------------------------------------------------------
// Lois (src/data/laws/belgium.json)
// ---------------------------------------------------------------------------

export type LawStatus = "confirmed" | "to_verify" | "game_estimate";
export type LawVariation = "reform" | "indexation" | "region" | "joint_committee";

export interface LawParam<T> {
  readonly value: T;
  readonly unit: string;
  readonly status: LawStatus;
  /** Ce qui peut faire évoluer la valeur. */
  readonly varies: readonly LawVariation[];
  readonly note: string;
}

export interface TaxBracket {
  /** Plafond annuel de la tranche en euros ; null = sans plafond. */
  readonly upTo: Euros | null;
  readonly rate: Rate;
}

export interface SickPayTier {
  readonly fromDay: number;
  readonly toDay: number;
  readonly employerRate: Rate;
}

export interface NoticeTier {
  readonly fromMonths: number;
  readonly weeks: number;
}

export interface FirstHireReduction {
  /** 1 = premier travailleur engagé. */
  readonly rank: number;
  readonly quarterlyReduction: Euros;
  /** null = durée illimitée. */
  readonly quarters: number | null;
}

export interface KilometreRates {
  readonly upTo12t: Euros;
  readonly from12To32t: Euros;
  readonly over32t: Euros;
}

export interface LawConfig {
  readonly meta: {
    readonly country: "BE";
    readonly asOf: IsoDate;
    readonly checkedOn: IsoDate;
    readonly readme: string;
    readonly statusLegend: Readonly<Record<LawStatus, string>>;
    readonly variesLegend: Readonly<Record<LawVariation, string>>;
    readonly simplifications: readonly string[];
  };
  readonly publicHolidays: {
    readonly fixed: LawParam<readonly MonthDay[]>;
    readonly easterOffsets: LawParam<readonly number[]>;
  };
  readonly vat: {
    readonly standardRate: LawParam<Rate>;
    readonly reducedRenovationRate: LawParam<Rate>;
    readonly renovationMinDwellingAgeYears: LawParam<number>;
    readonly franchiseThreshold: LawParam<Euros>;
    readonly quarterlyTurnoverCeiling: LawParam<Euros>;
    readonly quarterlyDueDay: LawParam<number>;
    readonly monthlyDueDay: LawParam<number>;
    readonly reverseChargeRate: LawParam<Rate>;
    readonly ossThreshold: LawParam<Euros>;
    readonly ossAverageRate: LawParam<Rate>;
    readonly underchargedVatPenaltyRate: LawParam<Rate>;
    readonly fraudPenaltyRate: LawParam<Rate>;
  };
  readonly invoicing: {
    readonly defaultPaymentTermDays: LawParam<number>;
    readonly maxPaymentTermDays: LawParam<number>;
    readonly lateInterestRate: LawParam<Rate>;
    readonly lateFixedCompensation: LawParam<Euros>;
    readonly peppolMandatorySince: LawParam<IsoDate>;
    readonly peppolMonthlyCost: LawParam<Euros>;
    readonly peppolFineTiers: LawParam<readonly Euros[]>;
  };
  readonly corporateTax: {
    readonly standardRate: LawParam<Rate>;
    readonly smeReducedRate: LawParam<Rate>;
    readonly smeReducedCeiling: LawParam<Euros>;
    readonly minDirectorRemuneration: LawParam<Euros>;
    readonly remunerationExemptYears: LawParam<number>;
    readonly maxLumpSumBenefitsShare: LawParam<Rate>;
    readonly prepaymentSurchargeRate: LawParam<Rate>;
    readonly prepaymentCredits: LawParam<readonly { readonly dueOn: MonthDay; readonly rate: Rate }[]>;
    readonly prepaymentExemptYears: LawParam<number>;
    readonly assessmentDue: LawParam<MonthDay>;
  };
  readonly dividends: {
    readonly withholdingRate: LawParam<Rate>;
    readonly vvprBisRate: LawParam<Rate>;
    readonly requiresNetAssetAndLiquidityTests: LawParam<boolean>;
    readonly liquidityTestMonths: LawParam<number>;
    readonly withholdingDueDays: LawParam<number>;
    readonly vvprBisFromFiscalYear: LawParam<number>;
  };
  readonly personalIncomeTax: {
    readonly brackets: LawParam<readonly TaxBracket[]>;
    readonly basicAllowance: LawParam<Euros>;
    readonly averageMunicipalSurcharge: LawParam<Rate>;
    readonly selfEmployedPrepaymentSurcharge: LawParam<boolean>;
  };
  readonly withholdingTax: {
    readonly rates: LawParam<readonly Rate[]>;
    readonly professionalExpenseRate: LawParam<Rate>;
    readonly professionalExpenseCeiling: LawParam<Euros>;
    readonly directorExpenseRate: LawParam<Rate>;
    readonly monthlyDueDay: LawParam<number>;
  };
  readonly selfEmployedContributions: {
    readonly brackets: LawParam<readonly TaxBracket[]>;
    readonly minimumAnnualIncome: LawParam<Euros>;
    readonly starterMinimumAnnualIncome: LawParam<Euros>;
    readonly starterQuarters: LawParam<number>;
    readonly managementFeeRate: LawParam<Rate>;
    readonly regularisationDelayYears: LawParam<number>;
    readonly provisionalReferenceYears: LawParam<number>;
    readonly latePenaltyRate: LawParam<Rate>;
  };
  readonly employerContributions: {
    readonly employeeRate: LawParam<Rate>;
    readonly baseEmployerRate: LawParam<Rate>;
    readonly blueCollarBaseMultiplier: LawParam<number>;
    readonly blueCollarHolidayQuarterlyRate: LawParam<Rate>;
    readonly blueCollarHolidayAnnualRate: LawParam<Rate>;
    readonly blueCollarHolidayAnnualDue: LawParam<MonthDay>;
    readonly blueCollarHolidayPayWithholding: LawParam<Rate>;
    readonly quarterlyWageCeiling: LawParam<Euros>;
    readonly dueDayAfterQuarter: LawParam<number>;
    readonly firstHires: LawParam<readonly FirstHireReduction[]>;
  };
  readonly holidays: {
    readonly annualDaysFullTime: LawParam<number>;
    readonly whiteCollarDoublePayRate: LawParam<Rate>;
    readonly whiteCollarDoublePayMonth: LawParam<number>;
    readonly whiteCollarDoublePayContributionShare: LawParam<Rate>;
  };
  readonly sickPay: {
    readonly blueCollar: LawParam<readonly SickPayTier[]>;
    readonly blueCollarMinSeniorityMonths: LawParam<number>;
    readonly whiteCollar: LawParam<readonly SickPayTier[]>;
    readonly longSicknessContributionRate: LawParam<Rate>;
    readonly longSicknessMinHeadcount: LawParam<number>;
  };
  readonly temporaryUnemployment: {
    readonly weatherEmployerDailySupplement: LawParam<Euros>;
  };
  readonly dismissal: {
    readonly noticeWeeks: LawParam<readonly NoticeTier[]>;
    readonly maxNoticeWeeks: LawParam<number>;
    readonly resignationNoticeWeeks: LawParam<readonly NoticeTier[]>;
    readonly noticePayAllowed: LawParam<boolean>;
  };
  readonly wageIndexation: {
    readonly cappedCycleStarts: LawParam<readonly IsoDate[]>;
    readonly cappedMonthlyWage: LawParam<Euros>;
    readonly pivotStep: LawParam<Rate>;
    readonly defaultAnnualRate: LawParam<Rate>;
  };
  readonly compliance: {
    readonly dimonaFineMin: LawParam<Euros>;
    readonly dimonaFineMax: LawParam<Euros>;
    readonly dimonaSolidarityContribution: LawParam<Euros>;
    readonly onssInspectionMonthlyProbability: LawParam<Rate>;
    readonly subcontractorOnssWithholding: LawParam<Rate>;
    readonly subcontractorTaxWithholding: LawParam<Rate>;
    readonly subcontractorSelfEmployedWithholding: LawParam<Rate>;
    readonly subcontractorMaxWithholding: LawParam<Rate>;
    readonly checkinatworkSiteThreshold: LawParam<Euros>;
    readonly decennialLiabilityYears: LawParam<number>;
    readonly presenceFineMin: LawParam<Euros>;
    readonly presenceFineMax: LawParam<Euros>;
    readonly taxInspectionMonthlyProbability: LawParam<Rate>;
    readonly environmentFineMin: LawParam<Euros>;
    readonly environmentFineMax: LawParam<Euros>;
    readonly overloadFineMin: LawParam<Euros>;
    readonly overloadFineMax: LawParam<Euros>;
    readonly privacyFineMin: LawParam<Euros>;
    readonly privacyFineMax: LawParam<Euros>;
  };
  /** Règles et montants de la CP 121, modifiables par CCT. */
  readonly cleaning: {
    readonly nightPremiumPerHour: LawParam<Euros>;
    readonly saturdayPremiumRate: LawParam<Rate>;
    readonly sundayPremiumRate: LawParam<Rate>;
    readonly extremePremiumRate: LawParam<Rate>;
    readonly yearEndReferenceStart: LawParam<MonthDay>;
    readonly yearEndPaymentMonth: LawParam<number>;
    readonly mealVoucherEmployerShare: LawParam<Euros>;
    readonly mealVoucherEmployerMaximum: LawParam<Euros>;
    readonly ecoVoucherYearlyMaximum: LawParam<Euros>;
    readonly workwearWeeklyAllowance: LawParam<Euros>;
    readonly carAllowancePerKm: LawParam<Euros>;
    readonly bicycleAllowancePerKm: LawParam<Euros>;
    readonly minimumShiftHours: LawParam<number>;
    readonly takeoverMinimumSeniorityMonths: LawParam<number>;
    readonly scheduleFineMin: LawParam<Euros>;
    readonly scheduleFineMax: LawParam<Euros>;
  };
  readonly partTime: {
    readonly scheduleNoticeBusinessDays: LawParam<number>;
    readonly extraHoursMonthlyCredit: LawParam<number>;
    readonly extraHoursPremiumRate: LawParam<Rate>;
  };
  readonly students: {
    readonly yearlyHours: LawParam<number>;
    readonly employerRate: LawParam<Rate>;
    readonly studentRate: LawParam<Rate>;
  };
  readonly publicProcurement: {
    readonly depositRate: LawParam<Rate>;
    readonly depositThreshold: LawParam<Euros>;
    readonly paymentTermDays: LawParam<number>;
    readonly longPaymentTermDays: LawParam<number>;
  };
  readonly lateCharges: {
    readonly vatInterestRate: LawParam<Rate>;
    readonly taxInterestRate: LawParam<Rate>;
    readonly onssInterestRate: LawParam<Rate>;
    readonly onssSurchargeRate: LawParam<Rate>;
    readonly taxPlanMaxMonths: LawParam<number>;
    readonly onssPlanMaxMonths: LawParam<number>;
  };
  readonly transport: {
    readonly firstVehicleCapacity: LawParam<Euros>;
    readonly extraVehicleCapacity: LawParam<Euros>;
    readonly maxDailyDrivingHours: LawParam<number>;
    readonly maxWeeklyDrivingHours: LawParam<number>;
    readonly tachographFineMin: LawParam<Euros>;
    readonly tachographFineMax: LawParam<Euros>;
  };
  readonly research: {
    readonly withholdingExemptionRate: LawParam<Rate>;
  };
  readonly kilometreCharge: {
    readonly minWeightTonnes: LawParam<number>;
    readonly euro6RatesPerKm: LawParam<Readonly<Record<Region, KilometreRates>>>;
    readonly regionsWithVat: LawParam<readonly Region[]>;
  };
  readonly incorporation: {
    readonly bceRegistrationCost: LawParam<Euros>;
    readonly vatActivationCost: LawParam<Euros>;
    readonly srlTotalCost: LawParam<Euros>;
    readonly srlMinimumCapital: LawParam<Euros>;
    readonly financialPlanHorizonMonths: LawParam<number>;
    readonly founderLiabilityYears: LawParam<number>;
  };
  readonly insolvency: {
    readonly reorganisationInitialMonths: LawParam<number>;
    readonly reorganisationMaxMonths: LawParam<number>;
    readonly paymentDefaultDaysBeforeWarning: LawParam<number>;
    readonly paymentDefaultDaysBeforeBankruptcy: LawParam<number>;
    readonly planMinimumRepaymentShare: LawParam<Rate>;
    readonly planMaxYears: LawParam<number>;
    readonly planVoteMajority: LawParam<Rate>;
    readonly founderLiabilityShare: LawParam<Rate>;
    readonly reorganisationCost: LawParam<Euros>;
  };
}

// ---------------------------------------------------------------------------
// Secteurs (src/data/sectors/*.json)
// ---------------------------------------------------------------------------

export type JointCommitteeCode = "121" | "145.04" | "140.03" | "124" | "200";

export interface WageCategory {
  readonly code: string;
  readonly label: string;
  /** Horaire pour un ouvrier, mensuel pour un employé (temps plein). */
  readonly minimumGross: Euros;
  /** Rendement par rapport à un travailleur de base (1). */
  readonly productivity: number;
  /** Gain de rendement apporté à toute l'équipe quand ce travailleur est présent. */
  readonly teamBonus: Rate;
}

export interface JointCommitteeConfig {
  readonly code: JointCommitteeCode;
  readonly label: string;
  readonly workerStatus: WorkerStatus;
  readonly weeklyHours: number;
  readonly wageCategories: readonly WageCategory[];
  readonly indexation: {
    readonly months: readonly number[];
    /** null = utiliser wageIndexation.defaultAnnualRate de la loi. */
    readonly expectedAnnualRate: Rate | null;
  };
  /** Part du brut annuel. */
  readonly yearEndBonusRate: Rate;
  readonly yearEndBonusPaidBy: "employer" | "sector_fund";
  /** Cotisations patronales propres au secteur, en plus de la base légale. */
  readonly extraEmployerContributionRate: Rate;
  readonly weatherUnemploymentAllowed: boolean;
  /** Ce que le marché paie au-dessus du barème : sans cela, personne ne postule. */
  readonly marketWagePremium: Rate;
  /** Part minimale d'un temps plein autorisée pour un contrat à temps partiel. */
  readonly minimumPartTimeShare: Rate;
}

/** Règles propres à un secteur. Le moteur choisit selon `kind`, jamais selon l'id du secteur. */
export type SectorMechanic =
  | {
      readonly kind: "staff_transfer";
      readonly probabilityOnContractWin: Rate;
      readonly minimumMonthlyHours: number;
      readonly eventTemplateId: string;
    }
  /** Jours où le travail extérieur s'arrête. */
  | {
      readonly kind: "weather_stop";
      /** 12 probabilités qu'un épisode commence un jour ouvrable, janvier en premier. */
      readonly dailyProbability: readonly Rate[];
      readonly spellDays: Range;
      readonly eventTemplateId: string;
    }
  | { readonly kind: "green_waste"; readonly costPerTonne: Euros }
  | {
      readonly kind: "subcontracting";
      /** Prix du sous-traitant, en part du prix du contrat encore à prester. */
      readonly priceShare: Rate;
      readonly dailyHours: number;
      readonly debtProbability: Rate;
      readonly names: readonly string[];
      readonly eventTemplateId: string;
    }
  | { readonly kind: "presence_registration"; readonly eventTemplateId: string }
  | { readonly kind: "renovation_vat"; readonly oldDwellingShare: Rate }
  | { readonly kind: "site_deposit"; readonly rates: readonly Rate[]; readonly acceptancePenalty: number; readonly termDays: number }
  | { readonly kind: "decennial_liability"; readonly permitId: string; readonly insuranceRate: Rate }
  | { readonly kind: "transport_licence"; readonly permitId: string }
  | {
      readonly kind: "driving_time";
      /** Capacité en plus, et heures de conduite en plus, quand le joueur tolère les dépassements. */
      readonly overtimeShare: Rate;
      /** Par jour ouvrable avec dépassement. */
      readonly checkProbability: Rate;
      readonly eventTemplateId: string;
    }
  | { readonly kind: "kilometre_charge" }
  /** Carburant suivi ; la clause d'un contrat répercute sa variation sur le prix. */
  | {
      readonly kind: "fuel_clause";
      /** Prix HTVA d'un litre au début de la partie. */
      readonly startingFuelPrice: Euros;
      readonly monthlyVolatility: Rate;
      readonly fuelShareOfPrice: Rate;
      readonly acceptancePenalty: number;
    }
  | {
      readonly kind: "eu_vat";
      readonly foreignShare: Rate;
      readonly countryCodes: readonly string[];
    }
  | {
      readonly kind: "recurring_revenue";
      readonly monthlyChurn: Rate;
      /** Hausse du taux de résiliation par 100 % de prix au-dessus du marché. */
      readonly priceSensitivity: number;
    }
  /** Prospection et avant-vente, payées à la signature. */
  | {
      readonly kind: "customer_acquisition";
      readonly oneOffShare: Rate;
      /** En mensualités du contrat récurrent. */
      readonly recurringMonths: number;
    }
  /** Bugs ou malfaçons : des heures en plus, non facturées, à la fin d'une mission. */
  | {
      readonly kind: "rework";
      readonly probability: Rate;
      /** Part des heures vendues à refaire. */
      readonly hoursShare: Range;
      readonly title: string;
      readonly body: string;
    }
  /** Corps de métier sous-traités dans le prix d'une mission, en part de ce prix. */
  | {
      readonly kind: "specialist_trades";
      readonly label: string;
      readonly shares: readonly { readonly serviceId: string; readonly priceShare: Rate }[];
    }
  | {
      readonly kind: "rd_withholding_exemption";
      readonly permitId: string;
      readonly eligibleWageCategoryCodes: readonly string[];
      readonly researchTimeShare: Rate;
    };

/** Licence, assurance ou inscription à obtenir une fois, parfois à renouveler. */
export interface PermitTemplate {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly cost: Euros;
  readonly monthlyCost: Euros;
  /** Faux pour une assurance ou une redevance publique. */
  readonly hasVat: boolean;
  readonly validityMonths: number | null;
  /** Effectif à partir duquel la démarche devient possible. */
  readonly minimumHeadcount: number;
  /** Aléas que cette démarche évite. */
  readonly preventsEventTemplateIds: readonly string[];
}

export interface AssetTemplate {
  readonly id: string;
  readonly label: string;
  readonly kind: AssetKind;
  readonly purchasePrice: Euros;
  readonly monthlyLeasePrice: Euros | null;
  readonly leaseMonths: number | null;
  readonly depreciationYears: number;
  readonly monthlyRunningCost: Euros;
  readonly massTonnes: number | null;
  readonly litresPer100Km: number | null;
  /** Vrai si l'entreprise peut en avoir plusieurs. */
  readonly allowsSeveral: boolean;
}

export interface ServiceTemplate {
  readonly id: string;
  readonly label: string;
  readonly customerKinds: readonly CustomerKind[];
  readonly billing: BillingModel;
  /** Délai d'exécution d'une mission ponctuelle ; null si récurrent. */
  readonly durationDays: number | null;
  /** Fourchette de prix de marché HTVA, au mois si récurrent. Prix et heures varient ensemble. */
  readonly marketPrice: { readonly min: Euros; readonly max: Euros };
  readonly labourHours: { readonly min: number; readonly max: number };
  /** Part du prix consommée en matières et fournitures. */
  readonly materialShare: Rate;
  readonly requiredAssetTemplateIds: readonly string[];
  /** Travail immobilier : ouvre l'autoliquidation B2B et, selon le cas, le taux de 6 %. */
  readonly isImmovableWork: boolean;
  readonly isOutdoor: boolean;
  readonly requiredPermitIds: readonly string[];
  /** Les clients ne confient ce travail qu'à une entreprise de cet âge, ou déjà équipée et en règle. */
  readonly availableAfterDays: number;
  /** Kilomètres de la mission, ou par mois. Le véhicule est le premier matériel exigé. */
  readonly kilometres: Range | null;
  readonly wasteTonnes: Range | null;
  /** 12 coefficients d'activité d'un contrat récurrent ; null = stable toute l'année. */
  readonly monthlyActivity: readonly number[] | null;
  /** Montant total du chantier dont la mission fait partie ; null = la mission seule. */
  readonly siteValue: Euros | null;
}

export interface FixedCost {
  readonly label: string;
  readonly monthlyNet: Euros;
  /** Faux pour une assurance. */
  readonly hasVat: boolean;
}

/** Équilibrage du marché : hypothèses de jeu, aucune règle légale. */
export interface MarketConfig {
  readonly opportunitiesPerMonth: number;
  readonly maxOpenOpportunities: number;
  readonly startingOpportunities: number;
  readonly opportunityValidityDays: number;
  readonly decisionDays: { readonly min: number; readonly max: number };
  /** Chance d'accord au prix du marché, pour une réputation moyenne. */
  readonly baseAcceptance: Rate;
  /** Baisse de cette chance par 100 % de prix en plus. */
  readonly priceSensitivity: number;
  /** Prix proposé par le client, en part du prix du marché. */
  readonly customerBudget: { readonly min: Rate; readonly max: Rate };
  readonly startDelayDays: { readonly min: number; readonly max: number };
  readonly privatePaymentTermDays: number;
  /** Part des clients professionnels qui imposent le délai contractuel maximal. */
  readonly longPaymentTermShare: Rate;
  readonly maxPaymentDelayDays: number;
  /** Probabilité d'impayé d'un client totalement non fiable. */
  readonly worstDefaultRate: Rate;
  readonly ownerDailyHours: number;
  /** Part du temps payé réellement prestée chez le client (hors trajets et pauses). */
  readonly productiveShare: Rate;
  /** Part de l'indexation des salaires répercutée sur les contrats récurrents. */
  readonly priceIndexationShare: Rate;
  readonly startingOverdraftLimit: Euros;
  readonly startingOwnerDraw: Euros;
  readonly startingAssets: readonly { readonly templateId: string; readonly financing: Asset["financing"] }[];
  readonly fixedCosts: readonly FixedCost[];
  readonly customerNames: Readonly<Record<CustomerKind, readonly string[]>>;
  readonly workerNames: readonly string[];
}

export interface Range {
  readonly min: number;
  readonly max: number;
}

export interface SectorConfig {
  readonly id: SectorId;
  readonly label: string;
  readonly jointCommittee: JointCommitteeConfig;
  /** 12 coefficients, janvier en premier ; 1 = demande moyenne. */
  readonly seasonality: readonly number[];
  /** Part du travail extérieur perdue un jour d'intempéries. */
  readonly weatherSensitivity: Rate;
  readonly services: readonly ServiceTemplate[];
  readonly assets: readonly AssetTemplate[];
  readonly permits: readonly PermitTemplate[];
  readonly mechanics: readonly SectorMechanic[];
  readonly events: readonly RandomEventTemplate[];
  /** Dilemmes, vie d'équipe et nouvelles tirés par stories.ts ; aussi présents dans `events`. */
  readonly stories: readonly StoryTemplate[];
  readonly startingCapital: { readonly recommended: Euros; readonly minimum: Euros };
  readonly market: MarketConfig;
  /** Simulation détaillée du nettoyage ; absente des autres secteurs. */
  readonly cleaning?: CleaningConfig;
}

// ---------------------------------------------------------------------------
// Entreprise
// ---------------------------------------------------------------------------

export type CompanyStatus = "active" | "judicial_reorganisation" | "bankrupt" | "closed";

export interface JudicialReorganisation {
  readonly openedOn: IsoDate;
  readonly protectionEndsOn: IsoDate;
  /** Part des créances sursitaires que le plan propose de rembourser. */
  readonly proposedRepaymentShare: Rate | null;
  readonly planApprovedOn: IsoDate | null;
  readonly proposedYears: number | null;
  readonly rejectedPlans: number;
  /** Jour du vote des créanciers ; null sans plan déposé. */
  readonly voteOn: IsoDate | null;
}

export interface BankruptcyOutcome {
  readonly declaredOn: IsoDate;
  /** Ce que la vente des biens et les créances rapportent. */
  readonly realisedAssets: Cents;
  readonly debts: Cents;
  readonly shortfall: Cents;
  /** Ce que le joueur doit sur ses biens personnels. */
  readonly personalLiability: Cents;
  readonly cause: "unlimited_liability" | "insufficient_equity" | "personal_guarantee" | "none";
}

export interface Company {
  readonly name: string;
  readonly legalForm: LegalForm;
  readonly region: Region;
  readonly sectorId: SectorId;
  readonly foundedOn: IsoDate;
  readonly status: CompanyStatus;
  /** Apports de départ, avant frais de constitution. */
  readonly startingEquity: Cents;
  /** Rémunération mensuelle brute du dirigeant (SRL) ou prélèvement privé (personne physique). */
  readonly ownerMonthlyDraw: Cents;
  readonly vatRegime: "quarterly" | "monthly" | "franchise";
  readonly reputation: number;
  readonly judicialReorganisation: JudicialReorganisation | null;
  readonly bankruptcy: BankruptcyOutcome | null;
}

// ---------------------------------------------------------------------------
// Personnel et matériel
// ---------------------------------------------------------------------------

export interface Employee {
  readonly id: EntityId;
  readonly name: string;
  readonly workerStatus: WorkerStatus;
  readonly wageCategoryCode: string;
  /** Horaire pour un ouvrier, mensuel temps plein pour un employé. */
  readonly grossRate: Cents;
  /** 1 = temps plein. */
  readonly workShare: Rate;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate | null;
  /** null = Dimona oubliée. */
  readonly dimonaFiledOn: IsoDate | null;
  /** Rang pour la réduction « premiers engagements » ; null si aucun droit. */
  readonly firstHireRank: number | null;
  /** 0 à 100 ; 50 = rendement ordinaire de la fonction. */
  readonly skill: number;
  /** 0 à 100. */
  readonly morale: number;
  readonly traits: readonly TraitId[];
  /** Coût mensuel HTVA d'un avantage accordé. */
  readonly monthlyPerk: Cents;
  /** Acompte déjà versé, retenu sur la prochaine paie. */
  readonly wageAdvance: Cents;
  readonly absence: {
    readonly kind: "sickness" | "holiday" | "weather_unemployment" | "training";
    readonly from: IsoDate;
    readonly until: IsoDate;
  } | null;
  /** Jours de chômage intempéries du mois en cours, vidés après la paie. */
  readonly weatherDays: readonly IsoDate[];
  readonly holidayDaysLeft: number;
  /** Dernière indexation : l'indexation plafonnée ne joue qu'une fois par cycle. */
  readonly lastIndexedOn: IsoDate | null;
}

export type AssetKind = "vehicle" | "machine" | "it_equipment" | "software";

interface AssetBase {
  readonly id: EntityId;
  readonly templateId: string;
  readonly kind: AssetKind;
  readonly label: string;
  readonly acquiredOn: IsoDate;
  readonly condition: number;
  /** Dernier jour d'immobilisation après une panne grave. */
  readonly unavailableUntil: IsoDate | null;
  readonly monthlyRunningCost: Cents;
}

export interface OwnedAsset extends AssetBase {
  readonly financing: "owned";
  readonly purchasePrice: Cents;
  readonly depreciationMonths: number;
  readonly bookValue: Cents;
}

export interface LeasedAsset extends AssetBase {
  readonly financing: "leased";
  readonly monthlyPayment: Cents;
  readonly leaseEndsOn: IsoDate;
}

export type Asset = OwnedAsset | LeasedAsset;

// ---------------------------------------------------------------------------
// Clients, devis, factures
// ---------------------------------------------------------------------------

/** `association` : copropriété ou ASBL, non assujettie à la TVA. */
export type CustomerKind = "private" | "business" | "public" | "association";
export type BillingModel = "one_off" | "monthly_recurring" | "milestones";

export interface Customer {
  readonly id: EntityId;
  readonly name: string;
  readonly kind: CustomerKind;
  readonly isVatRegistered: boolean;
  readonly countryCode: string;
  /** Caché au joueur : 0 = très mauvais payeur, 1 = très fiable. */
  readonly paymentReliability: number;
}

export type VatTreatment =
  | "standard_21"
  | "renovation_6"
  | "reverse_charge"
  | "intra_eu_reverse_charge"
  | "oss"
  | "franchise";

export type QuoteStatus = "draft" | "sent" | "negotiating" | "accepted" | "rejected" | "expired";

/** Totaux de la mission, ou par mois si récurrent. */
export interface JobQuantities {
  readonly kilometres: number;
  readonly wasteTonnes: number;
}

export interface Quote {
  readonly id: EntityId;
  readonly customerId: EntityId;
  readonly serviceTemplateId: string;
  readonly status: QuoteStatus;
  readonly createdOn: IsoDate;
  readonly validUntil: IsoDate;
  /** Prix HTVA proposé par le joueur, au mois si récurrent. */
  readonly netPrice: Cents;
  readonly marketPrice: Cents;
  readonly labourHours: number;
  readonly estimatedCost: Cents;
  /** Jour où le client répondra à un devis envoyé. */
  readonly decisionOn: IsoDate | null;
  /** Chance d'accord fixée à l'envoi, cachée au joueur ensuite. */
  readonly acceptance: Rate | null;
  readonly vatTreatment: VatTreatment;
  readonly paymentTermDays: number;
  readonly depositRate: Rate;
  readonly quantities: JobQuantities;
  /** null si ce n'est pas un logement privé. */
  readonly dwellingAgeYears: number | null;
  readonly negotiationRound: number;
  /** Délai souhaité par le client ; `paymentTermDays` est celui du devis. */
  readonly requestedTermDays: number;
  /** Clause d'indexation : révision annuelle, et carburant dans le transport. */
  readonly hasIndexation: boolean;
  /** Délai demandé dans la contre-offre du client. */
  readonly counterTermDays: number | null;
  /** Budget HTVA annoncé par le client : l'accepter signe le contrat aussitôt. */
  readonly customerCounterOffer: Cents | null;
}

export type ContractStatus = "planned" | "active" | "suspended" | "completed" | "terminated";

export interface ClientContract {
  readonly id: EntityId;
  readonly quoteId: EntityId | null;
  readonly customerId: EntityId;
  readonly serviceTemplateId: string;
  readonly status: ContractStatus;
  readonly billing: BillingModel;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate | null;
  /** Montant total, ou mensuel si la facturation est récurrente. */
  readonly netPrice: Cents;
  readonly vatTreatment: VatTreatment;
  readonly paymentTermDays: number;
  readonly assignedEmployeeIds: readonly EntityId[];
  readonly assignedAssetIds: readonly EntityId[];
  /** Heures totales, ou par mois complet si récurrent. */
  readonly requiredHours: number;
  /** Heures prestées depuis la dernière facture. */
  readonly completedHours: number;
  readonly quality: number;
  readonly nextInvoiceOn: IsoDate | null;
  readonly quantities: JobQuantities;
  readonly dwellingAgeYears: number | null;
  /** Acompte HTVA déjà facturé, à déduire de la facture finale. */
  readonly depositInvoiced: Cents;
  readonly hasIndexation: boolean;
  /** Prix du carburant à la signature si le contrat contient la clause ; sinon null. */
  readonly fuelPriceAtSignature: Euros | null;
  /** Prix signé par rapport au marché ; 1 = prix du marché. */
  readonly priceRatio: number;
  /** Heures de reprise non facturées ; null tant que la mission n'a pas été livrée une première fois. */
  readonly reworkHours: number | null;
}

export interface Permit {
  readonly templateId: string;
  readonly obtainedOn: IsoDate;
  readonly expiresOn: IsoDate | null;
}

/** Travail confié à un sous-traitant. Les dettes sont en centimes ; 0 = en règle. */
export interface Subcontract {
  readonly id: EntityId;
  readonly contractId: EntityId;
  readonly name: string;
  readonly netAmount: Cents;
  readonly onssDebt: Cents;
  readonly taxDebt: Cents;
  readonly status: "working" | "awaiting_decision" | "settled";
}

/** Choix du joueur, activés seulement si le secteur connaît la mécanique. */
export interface Policies {
  /** Met l'équipe en chômage temporaire les jours d'intempéries. */
  readonly weatherUnemployment: boolean;
  readonly presenceRegistration: boolean;
  readonly exceedDrivingTime: boolean;
}

/** Suite différée d'une décision. */
export interface ScheduledEvent {
  readonly templateId: string;
  readonly dueOn: IsoDate;
  readonly targetId: EntityId | null;
  readonly targetName: string;
}

export interface Operations {
  readonly policies: Policies;
  readonly permits: readonly Permit[];
  readonly subcontracts: readonly Subcontract[];
  readonly weatherUntil: IsoDate | null;
  /** Prix HTVA d'un litre ; null si le secteur ne le suit pas. */
  readonly fuelPrice: Euros | null;
  readonly scheduledEvents: readonly ScheduledEvent[];
  /** Hausse temporaire du prix des fournitures. */
  readonly materialShock: { readonly rate: Rate; readonly until: IsoDate } | null;
}

export type InvoiceStatus = "open" | "overdue" | "paid" | "written_off";

export interface Invoice {
  readonly id: EntityId;
  readonly number: string;
  readonly customerId: EntityId;
  readonly contractId: EntityId | null;
  readonly status: InvoiceStatus;
  readonly issuedOn: IsoDate;
  readonly dueOn: IsoDate;
  readonly netAmount: Cents;
  readonly vatTreatment: VatTreatment;
  /** 0 en autoliquidation. */
  readonly vatAmount: Cents;
  /** Tiré à l'émission et caché au joueur ; null = le client ne paiera pas spontanément. */
  readonly expectedPaymentOn: IsoDate | null;
  readonly paidOn: IsoDate | null;
  /** 1 = rappel, 2 = mise en demeure, 3 = recouvrement. */
  readonly remindersSent: number;
  readonly lastReminderOn: IsoDate | null;
  /** Intérêts réclamés (positif) ou note de crédit (négatif), TVA comprise. */
  readonly adjustment: Cents;
  readonly sentViaPeppol: boolean;
}

// ---------------------------------------------------------------------------
// Finances
// ---------------------------------------------------------------------------

export type LoanKind = "investment" | "cash_credit" | "vehicle";

export interface Loan {
  readonly id: EntityId;
  readonly lender: string;
  readonly kind: LoanKind;
  readonly principal: Cents;
  readonly outstanding: Cents;
  readonly annualRate: Rate;
  readonly monthlyPayment: Cents;
  readonly nextDueOn: IsoDate;
  /** Jour d'échéance contractuel, conservé même après un mois court. */
  readonly dueDay: number;
  /** Date du premier impayé en cours. */
  readonly arrearsSince: IsoDate | null;
  readonly personalGuarantee: boolean;
}

export type CreditProduct = LoanKind | "credit_line";

/** Demande en cours d'examen ou offre à signer. */
export interface CreditApplication {
  readonly id: EntityId;
  readonly product: CreditProduct;
  /** Montant du crédit, ou nouvelle limite de découvert. */
  readonly amount: Cents;
  readonly months: number;
  readonly annualRate: Rate;
  /** Matériel acheté avec un crédit d'investissement. */
  readonly assetTemplateId: string | null;
  readonly decisionOn: IsoDate;
  readonly status: "pending" | "offered";
}

export type LiabilityKind =
  | "vat"
  | "withholding_tax"
  | "social_security"
  | "self_employed_contributions"
  | "corporate_tax"
  | "personal_income_tax"
  | "wages"
  | "supplier"
  | "fine";

/**
 * Dette certaine avec échéance (montant négatif = remboursement à recevoir).
 * Un impôt pas encore déclaré est dans `accruals`.
 */
export interface Liability {
  readonly id: EntityId;
  readonly kind: LiabilityKind;
  readonly label: string;
  readonly amount: Cents;
  readonly createdOn: IsoDate;
  readonly dueOn: IsoDate;
  readonly status: "open" | "overdue" | "paid";
  readonly paidOn: IsoDate | null;
  readonly noticeSentOn: IsoDate | null;
  /** Majorations et intérêts déjà compris dans `amount`. */
  readonly lateCharges: Cents;
  /** Jour jusqu'auquel les intérêts de retard sont comptés. */
  readonly interestUntil: IsoDate | null;
  /** Même id pour toutes les tranches d'un plan. */
  readonly planId: EntityId | null;
  /** Gelée par le sursis d'une PRJ. */
  readonly isFrozen: boolean;
}

/** Sommes accumulées depuis la dernière déclaration, pas encore devenues des dettes à échéance. */
export interface Accruals {
  readonly outputVat: Cents;
  readonly deductibleVat: Cents;
  readonly withholdingTax: Cents;
  readonly socialSecurity: Cents;
  /** Vacances ouvriers de l'année, réclamées en une fois l'année suivante. */
  readonly holidayContribution: Cents;
  readonly selfEmployedContributions: Cents;
  readonly incomeTax: Cents;
}

/** Cumuls de l'année civile en cours, remis à zéro à la clôture. */
export interface FiscalYearToDate {
  readonly expenses: Cents;
  /** Rémunération brute versée au dirigeant de SRL. */
  readonly ownerRemuneration: Cents;
  readonly provisionalContributions: Cents;
  /** Versements anticipés, dans l'ordre de corporateTax.prepaymentCredits. */
  readonly prepayments: readonly Cents[];
}

export interface FiscalYearResult {
  readonly year: number;
  readonly profitBeforeTax: Cents;
  /** Revenu professionnel du dirigeant, base des cotisations d'indépendant. */
  readonly ownerIncome: Cents;
  readonly incomeTax: Cents;
}

export type LedgerCategory =
  | "equity"
  | "incorporation"
  | "customer_payment"
  | "loan"
  | "owner_draw"
  | "dividend"
  /** Cautionnement d'un marché public, bloqué puis rendu : ce n'est pas une charge. */
  | "deposit"
  | LiabilityKind;

/** Mouvement bancaire. La somme du journal égale toujours le solde bancaire. */
export interface LedgerEntry {
  readonly date: IsoDate;
  readonly category: LedgerCategory;
  /** Positif = entrée, négatif = sortie. */
  readonly amount: Cents;
  readonly label: string;
}

export interface Finances {
  readonly bankBalance: Cents;
  readonly overdraftLimit: Cents;
  readonly overdraftSince: IsoDate | null;
  /** Intérêts débiteurs du mois en cours, facturés à la fin du mois. */
  readonly overdraftInterest: Cents;
  readonly creditApplication: CreditApplication | null;
  /** Types de créanciers dont un plan n'a pas été respecté. */
  readonly brokenPlans: readonly LiabilityKind[];
  readonly accruals: Accruals;
  /** Réserve « TVA, précompte & cotisations dus ». Recalculée chaque jour. */
  readonly taxReserve: Cents;
  /** Solde bancaire moins réserve ; peut être négatif. Recalculée chaque jour. */
  readonly availableCash: Cents;
  /** Jours consécutifs avec au moins une dette échue impayée. */
  readonly daysInPaymentDefault: number;
  /** Charges du mois en cours, base du résultat mensuel. */
  readonly monthExpenses: Cents;
  /** Impôt sur le bénéfice mis en réserve ce mois-ci ; négatif si l'estimation baisse. */
  readonly monthIncomeTax: Cents;
  readonly fiscalYear: FiscalYearToDate;
  readonly closedFiscalYears: readonly FiscalYearResult[];
  readonly taxLossCarryForward: Cents;
}

export interface MonthlyMetrics {
  readonly month: YearMonth;
  /** CA facturé HTVA, encaissé ou non. */
  readonly invoicedRevenue: Cents;
  readonly cashIn: Cents;
  /** Paiements des clients, TVA comprise. */
  readonly collectedRevenue: Cents;
  readonly cashOut: Cents;
  readonly closingBankBalance: Cents;
  readonly closingTaxReserve: Cents;
  readonly closingAvailableCash: Cents;
  readonly receivables: Cents;
  readonly overdueReceivables: Cents;
  readonly headcount: number;
  /** CA facturé moins charges du mois, avant impôt sur le bénéfice. */
  readonly operatingResult: Cents;
  /** Résultat après l'impôt sur le bénéfice estimé pour le mois. */
  readonly netResult: Cents;
}

// ---------------------------------------------------------------------------
// Événements et messages vocaux
// ---------------------------------------------------------------------------

export type EventSeverity = "info" | "warning" | "critical";

export type EventKind =
  | "overdraft_started"
  | "liability_missed"
  | "loan_payment_missed"
  | "customer_payment_late"
  | "bankruptcy_risk"
  | "worker_sick"
  | "social_inspection"
  | "tax_inspection"
  | "vehicle_breakdown"
  | "customer_dispute"
  | "wage_indexation"
  | "vat_deadline"
  | "loan_approved"
  | "loan_refused"
  | "dimona_missing"
  | "weather_stop"
  | "quote_signed"
  | "quote_rejected"
  | "contract_lost"
  | "subcontractor_debt"
  | "customer_churn"
  | "vat_error"
  | "permit_expired"
  | "tachograph"
  | "data_breach"
  | "quote_counter_offer"
  | "formal_notice"
  | "payment_plan"
  | "reorganisation"
  | "bankruptcy"
  | "invoice_written_off"
  | "employee_departure"
  | "price_increase"
  | "contribution_regularisation"
  | "sector_specific"
  | "dilemma"
  | "team_drama"
  | "good_news"
  | "rival"
  | "owner_health"
  | "goal_reached"
  | "badge_earned"
  /** Étape ou réception d'un grand chantier. */
  | "project";

/** Ce à quoi se mesure un montant : un petit indépendant ne paie pas la facture d'une PME. */
export type AmountBasis =
  /** Valeur à neuf du véhicule visé. */
  | "vehicle_value"
  /** Valeur à neuf de tout le matériel hors véhicules. */
  | "equipment_value"
  /** Prix HTVA du contrat visé, au mois si récurrent. */
  | "contract_value"
  | "invoice_value"
  /** Chiffre d'affaires mensuel moyen des trois derniers mois. */
  | "monthly_revenue"
  /** Cent euros par travailleur en service. */
  | "headcount";

export interface ScaledAmount {
  readonly basis: AmountBasis;
  readonly share: Rate;
  readonly min: Euros;
  readonly max: Euros;
}

/** Montants en euros : les effets viennent des fichiers de données. */
export type EventEffect =
  | CleaningEffect
  | {
      readonly kind: "cost";
      readonly label: string;
      readonly amount: ScaledAmount;
      /** Faux si la TVA n'est pas récupérable : le montant est alors tout compris. Vrai par défaut. */
      readonly hasVat?: boolean;
    }
  | { readonly kind: "energy"; readonly delta: number }
  | { readonly kind: "morale"; readonly delta: number; readonly scope: "team" | "target" }
  | { readonly kind: "boost"; readonly boost: BoostKind; readonly rate: Rate; readonly days: number; readonly label: string }
  | { readonly kind: "end_boost"; readonly label: string }
  /** Travail en plus pour le client visé, facturé normalement. */
  | { readonly kind: "bonus_invoice"; readonly amount: ScaledAmount }
  | { readonly kind: "price_cut"; readonly share: Rate }
  /** Une part du prix sort des livres ; le client la règle en liquide, moins une ristourne. */
  | { readonly kind: "off_book_deal"; readonly share: Rate; readonly discount: Rate }
  /** Achat fictif déduit ; une part revient en liquide. */
  | { readonly kind: "padded_invoice"; readonly label: string; readonly amount: ScaledAmount; readonly returnedShare: Rate }
  | { readonly kind: "undeclared_cash"; readonly amount: ScaledAmount }
  /** Retrait sans justificatif : ce n'est pas une charge déductible. */
  | { readonly kind: "cash_withdrawal"; readonly label: string; readonly amount: ScaledAmount }
  /** TVA éludée sur tous les montants dissimulés, avec l'amende pour fraude. */
  | { readonly kind: "fraud_adjustment" }
  | { readonly kind: "undeclared_sanction" }
  | { readonly kind: "law_fine"; readonly fine: LawFine; readonly label: string }
  | { readonly kind: "qualified_opportunity" }
  /** Grand chantier visé : prix et travail en part, date en jours. */
  | { readonly kind: "project_change"; readonly price: Rate; readonly hours: Rate; readonly days: number }
  | { readonly kind: "rival_form"; readonly delta: number }
  | { readonly kind: "recruit" }
  | { readonly kind: "perk"; readonly monthly: Euros }
  /** Part du salaire brut mensuel versée tout de suite. */
  | { readonly kind: "wage_advance"; readonly share: Rate }
  | { readonly kind: "work_share"; readonly delta: number }
  | { readonly kind: "owner_rest"; readonly days: number; readonly energy: number }
  | {
      readonly kind: "liability";
      readonly liability: LiabilityKind;
      readonly label: string;
      readonly amount: ScaledAmount;
      readonly dueInDays: number;
    }
  | { readonly kind: "reputation"; readonly delta: number }
  | { readonly kind: "employee_absence"; readonly days: number }
  | { readonly kind: "payment_delay"; readonly days: number }
  | { readonly kind: "take_over_employee"; readonly wageCategoryCode: string; readonly workShare: Rate }
  | { readonly kind: "set_policy"; readonly policy: keyof Policies; readonly value: boolean }
  | { readonly kind: "pay_subcontractor"; readonly withhold: boolean }
  | { readonly kind: "open_judicial_reorganisation" }
  | { readonly kind: "declare_bankruptcy" }
  | { readonly kind: "sign_credit"; readonly accept: boolean }
  | { readonly kind: "payment_plan"; readonly months: number }
  | { readonly kind: "negotiate_quote"; readonly answer: "accept" | "halfway" | "refuse" }
  /** Remise sur la facture visée. */
  | { readonly kind: "credit_note"; readonly share: Rate }
  | { readonly kind: "raise_wage"; readonly rate: Rate }
  | { readonly kind: "employee_resigns" }
  | { readonly kind: "vehicle_out_of_service"; readonly days: number }
  | { readonly kind: "material_shock"; readonly rate: Rate; readonly days: number }
  | { readonly kind: "fuel_shock"; readonly rate: Rate }
  /** TVA rejetée sur une part du chiffre d'affaires de l'année, avec amende. */
  | { readonly kind: "tax_adjustment"; readonly revenueShare: Rate }
  /** Suite différée ; une seule issue est tirée, selon les poids. */
  | {
      readonly kind: "schedule";
      readonly days: number;
      readonly outcomes: readonly { readonly templateId: string; readonly weight: number }[];
    };

export type BoostKind = "productivity" | "demand" | "sickness" | "materials";
/** Fourchettes d'amendes de belgium.json, section compliance. */
export type LawFine = "environment" | "overload" | "privacy";

/** Ce qui doit exister pour que l'événement survienne ; l'élément tiré remplace {cible} dans le texte. */
export type EventRequirement =
  | "available_employee"
  | "vehicle"
  | "pending_business_invoice"
  | "open_invoice"
  /** Un contrat en cours consomme beaucoup de fournitures. */
  | "material_purchases"
  /** Une mission ponctuelle est en cours. */
  | "running_mission"
  | "running_contract"
  | "two_employees"
  | "loyal_employee"
  /** Chantiers de nettoyage en cours, par nature. */
  | "holiday_home_site"
  | "sensitive_site"
  | "food_site"
  | "early_office_site"
  | "loyal_site"
  | "largest_site"
  | "delicate_floor_site"
  | "fuel";

export interface EventChoice {
  readonly id: string;
  readonly label: string;
  readonly effects: readonly EventEffect[];
}

export interface RandomEventTemplate {
  readonly id: string;
  readonly kind: EventKind;
  readonly severity: EventSeverity;
  readonly title: string;
  readonly body: string;
  /** Par jour ouvrable. null = probabilité fixée par belgium.json ; 0 = déclenché par une règle. */
  readonly dailyProbability: Rate | null;
  readonly cooldownDays: number;
  readonly requires: EventRequirement | null;
  /** Effets immédiats, avant tout choix. */
  readonly onRaise: readonly EventEffect[];
  readonly choices: readonly EventChoice[];
  readonly voicemailTriggerId: string | null;
}

export type StoryGroup = "dilemma" | "drama" | "good_news" | "slip";

/** Histoire tirée par stories.ts. Listes vides = aucun filtre. `story` null = suite d'une autre histoire. */
export interface StoryTemplate extends RandomEventTemplate {
  readonly story: {
    readonly group: StoryGroup;
    readonly sectors: readonly SectorId[];
    readonly weight: number;
    readonly months: readonly number[];
  } | null;
}

/** Événement survenu en jeu, aléatoire ou produit par une règle du moteur. */
export interface RandomEvent {
  readonly id: EntityId;
  /** null si l'événement vient d'une règle du moteur. */
  readonly templateId: string | null;
  readonly kind: EventKind;
  readonly severity: EventSeverity;
  readonly raisedOn: IsoDate;
  readonly title: string;
  readonly body: string;
  readonly relatedEntityId: EntityId | null;
  readonly amount: Cents | null;
  /** Vide = simple information. Sinon, le jeu attend une décision. */
  readonly choices: readonly EventChoice[];
  readonly chosenOptionId: string | null;
  readonly voicemailTriggerId: string | null;
}

export type CallerRole =
  | "banker"
  | "worker"
  | "accountant"
  | "customer"
  | "supplier"
  | "subcontractor"
  | "social_inspector"
  | "tax_office"
  | "bailiff";

/** Associe un événement à une ou plusieurs voix de audioManifest.ts. */
export interface VoicemailTrigger {
  readonly id: string;
  readonly eventKinds: readonly EventKind[];
  readonly callerRole: CallerRole;
  /** Variantes possibles, ex. voice_banker_overdraft_01. */
  readonly audioIds: readonly string[];
  readonly cooldownDays: number;
  /** Vrai si le message ne s'espace pas davantage pendant une crise. */
  readonly isUrgent: boolean;
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------

export interface AudioSettings {
  /** 0 à 1. */
  readonly voiceVolume: number;
  /** 0 à 1. */
  readonly sfxVolume: number;
  readonly muted: boolean;
}

/** Séparés de la partie : une nouvelle partie ne remet pas le son à zéro. */
export interface AppSettings {
  readonly audio: AudioSettings;
  readonly hapticsEnabled: boolean;
  /** Nombre maximal de jours passés par « Avancer jusqu'au prochain événement ». */
  readonly fastForwardDays: number;
  /** Meilleur nombre d'étoiles par défi ; gardé d'une partie à l'autre. */
  readonly challengeStars: Readonly<Record<string, number>>;
}

// ---------------------------------------------------------------------------
// Vie du patron, équipe, rival, objectifs (src/data/*.json)
// ---------------------------------------------------------------------------

export type TraitId = "loyal" | "hard_worker" | "grumbler" | "absent_minded" | "talker" | "resourceful";

export interface Trait {
  readonly id: TraitId;
  readonly label: string;
  readonly description: string;
  /** S'ajoute au rendement (0,04 = +4 %). */
  readonly productivity: Rate;
  /** S'ajoute au moral vers lequel le travailleur revient. */
  readonly morale: number;
  /** Multiplie le risque de travail à reprendre. */
  readonly error: number;
  /** Multiplie le risque d'accepter une offre ailleurs. */
  readonly departure: number;
  /** S'ajoute au nombre de demandes de clients. */
  readonly demand: Rate;
}

export type LifestyleKind = "break" | "cushion" | "car" | "premises";

export interface LifestyleItem {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly price: Euros;
  readonly energy: number;
  readonly daysOff: number;
  readonly cooldownDays: number;
  readonly kind: LifestyleKind;
  readonly monthlyPayment: Euros;
  /** Loyer payé par la société au dirigeant. */
  readonly monthlyRent: Euros;
}

export interface LifestyleConfig {
  readonly startingSavings: Euros;
  readonly monthlyLivingCost: Euros;
  readonly items: readonly LifestyleItem[];
}

export interface NewsTemplate {
  readonly id: string;
  readonly headline: string;
  readonly body: string;
  readonly sectors: readonly SectorId[];
  readonly regions: readonly Region[];
  readonly months: readonly number[];
  readonly weathers: readonly Weather[];
  readonly trigger: "rival_up" | "rival_down" | null;
}

export type Metric =
  | "signed"
  | "recurring_signed"
  | "missions"
  | "collected"
  | "vat_on_time"
  | "winters"
  | "staff"
  | "recurring_running"
  | "reputation"
  | "morale"
  | "energy"
  | "monthly_revenue"
  | "total_revenue"
  | "available_cash"
  | "profit_streak"
  | "profit_years"
  | "dividends"
  | "rival_lead"
  | "vat_clean_days"
  | "zen_days"
  | "premises"
  | "projects_delivered"
  | "skilled_staff"
  | "running_ads"
  | "comebacks"
  | "fittings"
  | "dog_pets"
  | "public_contracts"
  | "sink_free_months"
  | "in_house_laundry"
  | "holiday_home_rotations"
  | "tracked_fleet"
  | "certifications"
  | "planned_sites"
  | "service_quality"
  | "hourly_margin";

export interface GoalTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly metric: Metric;
  readonly target: number;
  /** Proposé seulement à partir de cette valeur ; null = toujours. */
  readonly offeredFrom: number | null;
  readonly legalForm: LegalForm | null;
  readonly sectors: readonly SectorId[];
  readonly months: readonly number[];
  readonly isRepeatable: boolean;
  readonly reward: readonly EventEffect[];
}

export interface BadgeTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly metric: Metric;
  readonly target: number;
  /** Vide = tous les secteurs. */
  readonly sectors: readonly SectorId[];
}

export interface Boost {
  readonly kind: BoostKind;
  readonly rate: Rate;
  readonly until: IsoDate;
  readonly label: string;
}

export interface Rival {
  readonly name: string;
  readonly boss: string;
  /** Santé commerciale, 0 à 100. */
  readonly form: number;
  readonly reputation: number;
}

export interface NewsItem {
  readonly id: string;
  readonly headline: string;
  readonly body: string;
  readonly on: IsoDate;
}

export interface ActiveGoal {
  readonly id: string;
  readonly startedOn: IsoDate;
  /** Valeur du compteur au départ ; 0 pour un niveau à atteindre. */
  readonly baseline: number;
}

export interface PersonalMovement {
  readonly date: IsoDate;
  readonly amount: Cents;
  readonly label: string;
}

/** Argent privé du dirigeant : jamais mêlé à la banque de l'entreprise. */
export interface PersonalWealth {
  readonly savings: Cents;
  /** Coussin mis de côté, en plus de l'épargne. */
  readonly cushion: Cents;
  /** Liquide non déclaré : ne peut pas entrer dans l'épargne, il ne paie que la vie courante. */
  readonly undeclaredCash: Cents;
  readonly ownedItemIds: readonly string[];
  readonly lastBoughtOn: Readonly<Record<string, IsoDate>>;
  readonly movements: readonly PersonalMovement[];
  readonly grossDividends: Cents;
  /** Apports privés versés à l'entreprise depuis sa création. */
  readonly injected: Cents;
}

export interface CareerStats {
  readonly signed: number;
  readonly recurringSigned: number;
  readonly missions: number;
  readonly collected: number;
  readonly vatOnTime: number;
  readonly winters: number;
  /** Début de la période sans retard de TVA. */
  readonly vatCleanSince: IsoDate;
  /** Début de la période d'énergie suffisante ; null sous le seuil. */
  readonly zenSince: IsoDate | null;
}

export interface Life {
  /** Tirages séparés : les histoires ne changent pas les tirages économiques. */
  readonly rngState: number;
  /** 0 à 100. */
  readonly energy: number;
  /** Dernier jour de repos ; null au travail. */
  readonly offUntil: IsoDate | null;
  readonly boosts: readonly Boost[];
  /** Montants HTVA cachés à l'administration depuis le dernier redressement. */
  readonly concealed: Cents;
  readonly personal: PersonalWealth;
  readonly rival: Rival;
  /** De la plus ancienne à la plus récente. */
  readonly news: readonly NewsItem[];
  readonly goals: readonly ActiveGoal[];
  /** Nombre de fois où chaque objectif a été atteint. */
  readonly completedGoals: Readonly<Record<string, number>>;
  readonly badges: readonly { readonly id: string; readonly earnedOn: IsoDate }[];
  readonly stats: CareerStats;
  /** Premier numéro d'événement pas encore compté dans `stats`. */
  readonly eventCursor: number;
}

// ---------------------------------------------------------------------------
// État de partie et sauvegarde
// ---------------------------------------------------------------------------

export type Weather = "clear" | "rain" | "storm" | "frost" | "snow" | "heatwave";

export interface GameState {
  readonly progress: Progress;
  /** Grands chantiers : offre, avancement et réalisations. */
  readonly projects: Projects;
  /** Candidats, formations et attentions pour l'équipe. */
  readonly people: People;
  /** Publicité, avis en ligne et anciens clients. */
  readonly clientele: Clientele;
  readonly workplace: Workplace;
  readonly currentDate: IsoDate;
  readonly dayNumber: number;
  /** État du générateur pseudo-aléatoire : même graine, mêmes choix, même partie. */
  readonly rngState: number;
  readonly nextId: number;
  readonly weather: Weather;
  /** 1 au départ ; suit l'indexation des salaires pour les barèmes et les prix du marché. */
  readonly wageIndexFactor: number;
  readonly company: Company;
  readonly operations: Operations;
  readonly finances: Finances;
  readonly employees: readonly Employee[];
  readonly assets: readonly Asset[];
  readonly customers: readonly Customer[];
  readonly quotes: readonly Quote[];
  readonly contracts: readonly ClientContract[];
  readonly invoices: readonly Invoice[];
  readonly loans: readonly Loan[];
  readonly liabilities: readonly Liability[];
  readonly events: readonly RandomEvent[];
  readonly ledger: readonly LedgerEntry[];
  readonly monthlyMetrics: readonly MonthlyMetrics[];
  readonly life: Life;
  /** null hors du secteur du nettoyage. */
  readonly cleaning: CleaningState | null;
}

export interface SaveFile {
  /** Augmenté à chaque changement de structure ; sert aux migrations de storage.ts. */
  readonly schemaVersion: number;
  readonly settings: AppSettings;
  readonly game: GameState | null;
}
