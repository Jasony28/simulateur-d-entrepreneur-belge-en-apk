/** Module nettoyage (CP 121) : données de cleaningDeep.json et état propre au secteur. */
import type { Cents, EntityId, Euros, IsoDate, Range, Rate, TraitId, YearMonth } from "./game";

export type SlotId = "morning" | "midday" | "evening" | "night" | "weekend";
export type ZoneId = "centre" | "industrial" | "north" | "south" | "neighbour";
export type PaceId = "careful" | "normal" | "fast";
export type ProductRangeId = "ready" | "concentrate" | "eco";
export type SupplyId = "products" | "hygiene" | "linen";
export type FacilityId = "home" | "box" | "depot";
export type MobilityMode = "car" | "bike";
export type ClockingMode = "paper" | "software";
export type OwnerRole = "office" | "mixed" | "field";
export type PremiumKind = "night" | "saturday" | "sunday" | "extreme";
export type CertificationId = "vca" | "chemistry" | "glass" | "height" | "haccp" | "first_aid";
export type BenefitId = "eco_vouchers" | "meal_vouchers" | "loyalty_bonus" | "work_phone" | "workwear";

// ---------------------------------------------------------------------------
// Données (cleaningDeep.json)
// ---------------------------------------------------------------------------

export interface CleaningFamily {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** Contrainte propre, en une phrase. */
  readonly constraint: string;
}

export interface CleaningService {
  readonly serviceId: string;
  readonly familyId: string;
  /** Cadence de référence en m² par heure, sol dur dégagé. */
  readonly squareMetresPerHour: number;
  /** Passages par semaine possibles ; [0] = mission ponctuelle. */
  readonly visitsPerWeek: readonly number[];
  readonly slots: Readonly<Partial<Record<SlotId, number>>>;
  readonly zones: Readonly<Partial<Record<ZoneId, number>>>;
  readonly floorIds: readonly string[];
  readonly certificationIds: readonly CertificationId[];
  /** Matériel conseillé : son absence pèse sur la qualité et la sécurité. */
  readonly recommendedAssetIds: readonly string[];
  readonly minimumReputation: number;
  /** Usure physique et morale ; 1 = bureau ordinaire. */
  readonly hardness: number;
  /** Sévérité du client sur les oublis ; 1 = normale. */
  readonly strictness: number;
  /** Probabilité mensuelle d'une visite surprise. */
  readonly visitProbability: Rate;
  readonly linenKgPerVisit: number;
  readonly premium: PremiumKind | null;
  /** Vrai si le travail ne s'obtient que par appel d'offres. */
  readonly isTenderOnly: boolean;
  /** Noms propres à ce type de client ; vide = noms habituels du secteur. */
  readonly customerNames: readonly string[];
}

interface Labelled<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface CleaningSlot extends Labelled<SlotId> {
  readonly hours: string;
  readonly premium: PremiumKind | null;
  /** Ce que le marché paie en plus pour ce créneau. */
  readonly priceUplift: Rate;
}

/** Condition de surface ou d'encombrement ; multiplie la cadence. */
export interface CleaningRateFactor extends Labelled<string> {
  readonly rate: number;
}

export interface CleaningPace extends Labelled<PaceId> {
  /** Multiplie le temps accordé. */
  readonly hours: number;
  readonly quality: number;
}

/** Ce que change un matériel du catalogue. Liste vide = partout. */
export interface CleaningGear {
  readonly assetId: string;
  readonly floorIds: readonly string[];
  readonly serviceIds: readonly string[];
  /** Part du temps gagnée. */
  readonly timeSaved: Rate;
  readonly quality: number;
  /** Part de la pénibilité évitée. */
  readonly strainSaved: Rate;
}

export interface CleaningProductRange extends Labelled<ProductRangeId> {
  readonly description: string;
  /** Prix HTVA des produits d'une heure de travail. */
  readonly costPerHour: Euros;
  /** Gaspillage sans doseur automatique. */
  readonly wasteWithoutDoser: Rate;
  readonly strain: number;
  readonly quality: number;
}

export interface CleaningFacility extends Labelled<FacilityId> {
  readonly description: string;
  readonly monthlyRent: Euros;
  /** Stock maximal par fourniture, dans son unité. */
  readonly capacity: Readonly<Record<SupplyId, number>>;
  readonly deliveryFee: Euros;
  readonly bulkDiscount: Rate;
  /** Multiplie le coût kilométrique : un coffre surchargé use la voiture. */
  readonly vehicleWear: number;
  readonly allowsLaundry: boolean;
}

export interface CleaningCertification extends Labelled<CertificationId> {
  readonly description: string;
  readonly cost: Euros;
}

export interface CleaningBenefit extends Labelled<BenefitId> {
  readonly description: string;
  readonly morale: number;
  /** Multiplie le risque de départ. */
  readonly departure: number;
}

export interface TenderBuyer {
  readonly id: string;
  readonly customerNames: readonly string[];
  readonly label: string;
  readonly minimumReputation: number;
  readonly minimumMonths: number;
  readonly needsEcoRange: boolean;
  readonly certificationIds: readonly CertificationId[];
  readonly weights: { readonly price: number; readonly quality: number; readonly reactivity: number };
  readonly monthlyHours: Range;
}

export interface CleaningConfig {
  readonly families: readonly CleaningFamily[];
  readonly services: readonly CleaningService[];
  readonly slots: readonly CleaningSlot[];
  readonly floors: readonly CleaningRateFactor[];
  readonly clutters: readonly CleaningRateFactor[];
  readonly paces: readonly CleaningPace[];
  readonly zones: readonly Labelled<ZoneId>[];
  /** Aller simple entre deux zones, dans l'ordre de `zones`. */
  readonly travelMinutes: readonly (readonly number[])[];
  readonly travelKilometres: readonly (readonly number[])[];
  readonly gear: readonly CleaningGear[];
  readonly ranges: readonly CleaningProductRange[];
  readonly facilities: readonly CleaningFacility[];
  readonly certifications: readonly CleaningCertification[];
  readonly benefits: readonly CleaningBenefit[];
  readonly tenderBuyers: readonly TenderBuyer[];
  readonly settings: CleaningSettings;
}

/** Réglages d'équilibrage : hypothèses de jeu, aucune règle légale. */
export interface CleaningSettings {
  /** Le marché paie les trajets et indemnités normaux. */
  readonly marketUplift: Rate;
  readonly maximumHoursPerVisit: number;
  readonly travel: {
    /** Part des trajets partagée entre chantiers voisins sans planning. */
    readonly automaticSharing: Rate;
    readonly flyingTeamSharing: Rate;
    readonly maximumStops: number;
    readonly vehicleCostPerKm: Euros;
    /** Kilomètres domicile-chantier indemnisés par jour et par travailleur. */
    readonly commuteKilometres: number;
    readonly bikeMinutesFactor: number;
    /** Au-delà de cette distance, personne ne prend le vélo. */
    readonly bikeMaximumKilometres: number;
  };
  readonly supplies: {
    /** Consommables sanitaires par m² et par mois, en unités. */
    readonly hygienePerSquareMetre: number;
    readonly hygieneUnitCost: Euros;
    /** Marge habituelle sur les consommables et le linge refacturés. */
    readonly resaleMargin: Rate;
    readonly leadDays: number;
    readonly reorderDays: number;
    /** Dépannage au magasin du coin. */
    readonly emergencyPriceFactor: number;
    readonly stockOutQuality: number;
    readonly doserAssetId: string;
  };
  readonly laundry: {
    readonly assetId: string;
    readonly microfibreKgPerHour: number;
    readonly externalCostPerKg: Euros;
    readonly inHouseCostPerKg: Euros;
    /** Un colis de linge propre, en kg. */
    readonly linenUnitKg: number;
  };
  readonly clocking: {
    readonly paperMinutesPerDay: Range;
    readonly softwareMinutesPerDay: number;
    readonly softwareMonthlyBase: Euros;
    readonly softwareMonthlyPerUser: Euros;
    readonly checkedLeakFactor: number;
    readonly checkEnergy: number;
    /** Extras facturables que la traçabilité révèle, en part du CA récurrent. */
    readonly tracedExtrasShare: Rate;
    readonly paperDisputeProbability: Rate;
    readonly paperFineProbability: Rate;
  };
  readonly owner: Readonly<Record<OwnerRole, { readonly dailyHours: number; readonly dailyEnergy: number }>>;
  readonly quality: {
    readonly base: number;
    readonly certified: number;
    readonly uncertified: number;
    readonly missingGear: number;
    readonly dedicatedTeam: number;
    readonly software: number;
    readonly strainWeight: number;
    readonly shortfallWeight: number;
    readonly high: number;
    readonly low: number;
    readonly visitReputation: number;
    readonly referralProbability: Rate;
  };
  readonly strain: {
    readonly monthlyGain: number;
    readonly recoveryRate: Rate;
    readonly sicknessWeight: number;
    readonly injuryThreshold: number;
    readonly injuryProbability: Rate;
    readonly injuryDays: number;
    readonly accidentDailyProbability: Rate;
    readonly accidentDays: Range;
    /** Surprime mensuelle par sinistre des douze derniers mois. */
    readonly insurancePerIncident: Euros;
    readonly maximumInsuredIncidents: number;
  };
  readonly pool: {
    readonly flyingWagePremium: Rate;
    readonly studentHourlyGross: Euros;
    readonly studentProductivity: number;
    readonly studentWeeklyHours: readonly number[];
    readonly maximumStudents: number;
    readonly studentNames: readonly string[];
    readonly agencyHourlyCost: Euros;
    readonly agencyProductivity: Range;
    readonly agencyDailyHours: number;
    readonly agencyDays: readonly number[];
    readonly extraHoursChoices: readonly number[];
  };
  readonly benefitCosts: {
    readonly mealVoucherEmployerShare: Euros;
    readonly phoneMonthly: Euros;
    readonly workwearMonthly: Euros;
    readonly loyaltyRatePerYear: Rate;
  };
  readonly renegotiation: { readonly increase: Rate; readonly cooldownDays: number };
  readonly planning: {
    readonly splitShiftMorale: number;
    /** Temps gagné par une équipe fixe, qui connaît les lieux. */
    readonly familiarityGain: Rate;
    readonly shortNoticeMorale: number;
    readonly rotationWindowHours: number;
    readonly rotationQualityLoss: number;
  };
  readonly takeover: {
    readonly seniorityYears: Range;
    readonly wagePremium: Range;
    /** Indemnité réclamée en cas de refus, en mois de salaire des personnes concernées. */
    readonly refusalMonths: number;
  };
  readonly tenders: {
    readonly monthlyProbability: Rate;
    readonly maximumOpen: number;
    readonly openDays: Range;
    readonly durationMonths: readonly number[];
    readonly rivals: Range;
    readonly rivalPrice: Range;
    readonly rivalQuality: Range;
    readonly longTermShare: Rate;
    readonly paymentReliability: number;
    readonly rivalNames: readonly string[];
    readonly quietDays: number;
  };
  readonly audit: { readonly profitableHourlyMargin: Euros; readonly historyMonths: number };
}

// ---------------------------------------------------------------------------
// État
// ---------------------------------------------------------------------------

/** Ce que le site a réellement coûté depuis le début du mois. */
export interface SiteLog {
  readonly workedHours: number;
  readonly travelHours: number;
  readonly kilometres: number;
  readonly reworkHours: number;
  readonly complaints: number;
  readonly stockOutDays: number;
  readonly revenue: Cents;
  /** Dépannages, gestes commerciaux et reprises payées. */
  readonly extraCosts: Cents;
}

export interface SiteMonth {
  readonly month: YearMonth;
  readonly revenue: Cents;
  readonly margin: Cents;
  readonly workedHours: number;
  readonly travelHours: number;
  readonly reworkHours: number;
  readonly leakHours: number;
  readonly complaints: number;
}

/** Fiche technique d'un chantier. Clé de `CleaningState.sites` : id du devis. */
export interface CleaningSite {
  readonly quoteId: EntityId;
  readonly serviceId: string;
  readonly surface: number;
  readonly floorId: string;
  readonly clutterId: string;
  /** 0 pour une mission ponctuelle. */
  readonly visitsPerWeek: number;
  readonly slot: SlotId;
  readonly zone: ZoneId;
  readonly pace: PaceId;
  readonly includesHygiene: boolean;
  /** Temps au rythme normal et sans matériel, par mois ou pour la mission. */
  readonly standardHours: number;
  /** Prix du marché pour le travail seul ; null si le devis date d'avant le module. */
  readonly labourPrice: Cents | null;
  readonly quality: number;
  /** Souvenir d'une visite ou d'un incident ; s'efface de moitié chaque mois. */
  readonly qualityMemory: number;
  readonly renegotiatedOn: IsoDate | null;
  readonly log: SiteLog;
  readonly history: readonly SiteMonth[];
}

/** Dossier d'un travailleur. L'id "owner" est celui du dirigeant. */
export interface WorkerProfile {
  readonly certificationIds: readonly CertificationId[];
  readonly training: { readonly certificationId: CertificationId; readonly on: IsoDate } | null;
  /** Fatigue physique, 0 à 100. */
  readonly strain: number;
  readonly role: "regular" | "flying";
  /** Ancienneté gardée lors d'une reprise ; null = date d'entrée. */
  readonly seniorityFrom: IsoDate | null;
  /** Heures complémentaires par mois demandées à un temps partiel. */
  readonly extraMonthlyHours: number;
}

export interface CleaningStudent {
  readonly id: EntityId;
  readonly name: string;
  readonly weeklyHours: number;
  readonly startsOn: IsoDate;
  /** Heures de l'année civile, tous employeurs supposés confondus. */
  readonly yearHours: number;
  /** Heures du mois pas encore payées. */
  readonly unpaidHours: number;
  readonly unpaidOverQuotaHours: number;
  readonly isWarned: boolean;
}

export interface AgencyBooking {
  readonly people: number;
  readonly from: IsoDate;
  readonly until: IsoDate;
  readonly productivity: number;
}

export interface TakeoverCandidate {
  readonly name: string;
  readonly wageCategoryCode: string;
  readonly grossRate: Cents;
  readonly workShare: Rate;
  readonly seniorityFrom: IsoDate;
  readonly traits: readonly TraitId[];
}

export interface Takeover {
  readonly contractId: EntityId;
  readonly candidates: readonly TakeoverCandidate[];
}

export interface TenderBid {
  readonly name: string;
  readonly isOwn: boolean;
  readonly monthlyPrice: Cents;
  /** 0 à 1. */
  readonly quality: Rate;
  readonly reactivity: Rate;
}

export interface TenderScore extends TenderBid {
  readonly pricePoints: number;
  readonly qualityPoints: number;
  readonly reactivityPoints: number;
  readonly total: number;
}

export interface PublicTender {
  readonly id: EntityId;
  readonly buyerId: string;
  readonly customerName: string;
  readonly closesOn: IsoDate;
  readonly durationMonths: number;
  /** Estimation HTVA publiée, par mois. */
  readonly estimate: Cents;
  readonly paymentTermDays: number;
  readonly site: CleaningSite;
  readonly rivals: readonly TenderBid[];
  readonly bid: TenderBid | null;
  /** Classement publié après l'attribution. */
  readonly ranking: readonly TenderScore[] | null;
}

export interface PublicContract {
  readonly contractId: EntityId;
  readonly endsOn: IsoDate;
  /** Cautionnement bloqué ; toujours à l'entreprise, mais plus sur son compte. */
  readonly deposit: Cents;
}

export interface CleaningMonth {
  readonly month: YearMonth;
  readonly paidHours: number;
  readonly workedHours: number;
  readonly travelHours: number;
  readonly leakHours: number;
  readonly absenceRate: Rate;
  readonly averageQuality: number;
  readonly recurringRevenue: Cents;
  readonly oneOffRevenue: Cents;
  readonly margin: Cents;
  readonly sinks: number;
}

export interface CleaningState {
  /** Tirages séparés : le module ne change pas le hasard du reste du jeu. */
  readonly rngState: number;
  readonly nextId: number;
  readonly sites: Readonly<Record<EntityId, CleaningSite>>;
  readonly workers: Readonly<Record<EntityId, WorkerProfile>>;
  readonly ownerRole: OwnerRole;
  readonly mobility: MobilityMode;
  readonly clocking: ClockingMode;
  /** Minutes perdues par travailleur et par jour ce mois-ci. */
  readonly leakMinutes: number;
  readonly isClockingChecked: boolean;
  readonly range: ProductRangeId;
  readonly stock: Readonly<Record<SupplyId, number>>;
  readonly orders: readonly { readonly supply: SupplyId; readonly units: number; readonly arrivesOn: IsoDate }[];
  readonly isAutoRestock: boolean;
  readonly facility: { readonly id: FacilityId; readonly zone: ZoneId };
  readonly benefitIds: readonly BenefitId[];
  readonly students: readonly CleaningStudent[];
  readonly agency: AgencyBooking | null;
  readonly takeovers: readonly Takeover[];
  readonly tenders: readonly PublicTender[];
  readonly publicContracts: readonly PublicContract[];
  /** Contrats récurrents dont la fin est déjà fixée : préavis donné ou marché public à terme. */
  readonly endings: Readonly<Record<EntityId, IsoDate>>;
  /** Heures à refaire gratuitement, prises sur les prochains jours. */
  readonly pendingReworkHours: number;
  /** Jours d'accident ou d'arrêt TMS, pour la prime d'assurance. */
  readonly incidents: readonly IsoDate[];
  /** Horaires changés sans le délai de prévenance ce mois-ci. */
  readonly scheduleBreaches: number;
  /** Jours de travailleur prévus et perdus ce mois-ci. */
  readonly attendance: { readonly expected: number; readonly missed: number };
  /** Brut du personnel depuis le 1er juillet : base de la prime de fin d'année. */
  readonly yearEndBase: Cents;
  /** Même base pour la période close, tant que la prime n'est pas versée. */
  readonly yearEndDue: Cents;
  readonly months: readonly CleaningMonth[];
  readonly counters: {
    readonly publicWon: number;
    readonly rotations: number;
    readonly sinkFreeMonths: number;
  };
}

/** Effets de décision propres au nettoyage ; sans effet ailleurs. */
export type CleaningEffect =
  | { readonly kind: "staff_takeover"; readonly accept: "all" | "none" }
  | { readonly kind: "site_quality"; readonly delta: number }
  /** Heures refaites sans les facturer, en part des heures d'une période. */
  | { readonly kind: "site_rework"; readonly share: Rate }
  | { readonly kind: "lose_contract"; readonly reason: string }
  | { readonly kind: "end_student" }
  | { readonly kind: "add_stock"; readonly supply: SupplyId; readonly units: number }
  | { readonly kind: "work_incident"; readonly days: number };
