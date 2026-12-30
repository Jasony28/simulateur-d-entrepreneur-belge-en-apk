/** Progression du joueur : niveaux, talents, classement local et négociation au téléphone. */
import type { Cents, Euros, IsoDate, LegalForm, Metric, Rate, Region, SectorId, VatTreatment, YearMonth } from "./game";

export type TalentEffectKind =
  | "acceptance" | "patience" | "read_ceiling" | "read_reliability" | "demand" | "productivity" | "sickness"
  | "stamina" | "crisis_calm" | "monthly_morale" | "monthly_reputation" | "quarterly_request";

export interface Talent {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly effect: { readonly kind: TalentEffectKind; readonly value: number };
}

export type MonthVerdict = "great" | "good" | "flat" | "bad";

interface Range {
  readonly min: number;
  readonly max: number;
}

export interface ProgressConfig {
  readonly levels: readonly { readonly title: string; readonly experience: number }[];
  readonly points: { readonly signed: number; readonly mission: number; readonly goal: number; readonly badge: number; readonly revenuePerPoint: number };
  /** La réputation offerte par un talent s'arrête ici. */
  readonly reputationCap: number;
  readonly league: {
    readonly scale: Readonly<Record<SectorId, number>>;
    /** Chiffre mensuel du rival en forme moyenne, en euros. */
    readonly rivalRevenue: number;
    readonly drift: Range;
    readonly companies: readonly { readonly name: string; readonly revenue: number }[];
  };
  readonly comments: Readonly<Record<MonthVerdict, readonly string[]>>;
}

export type ArgumentId = "quality" | "figures" | "silence" | "chat";
export type ReactionStrength = "strong" | "fair" | "weak";
export type PersonalityId = "hurried" | "suspicious" | "chatty" | "demanding" | "stingy";

export interface Personality {
  readonly id: PersonalityId;
  readonly label: string;
  /** Prix maximal du client, en part du prix du marché. */
  readonly ceiling: Range;
  readonly reactions: Readonly<Record<ArgumentId, ReactionStrength>>;
  readonly openings: readonly string[];
  readonly strong: readonly string[];
  readonly fair: readonly string[];
  readonly weak: readonly string[];
}

export interface HagglingConfig {
  readonly energyCost: number;
  readonly minimumEnergy: number;
  readonly patience: number;
  /** Part de l'écart restant que le client comble. */
  readonly steps: Readonly<Record<ReactionStrength, Rate>>;
  readonly patienceCost: Readonly<Record<ReactionStrength, number>>;
  readonly arguments: readonly { readonly id: ArgumentId; readonly label: string; readonly line: string }[];
  readonly personalities: readonly Personality[];
  readonly final: readonly string[];
  readonly hangup: readonly string[];
  readonly deal: readonly string[];
}

/** Un appel en cours ou terminé. Le prix ne bouge que par les arguments. */
export interface PhoneCall {
  readonly quoteId: string;
  readonly personalityId: PersonalityId;
  readonly vatTreatment: VatTreatment;
  readonly openingOffer: Cents;
  readonly offer: Cents;
  /** Caché au joueur, sauf talent. */
  readonly ceiling: Cents;
  readonly patience: number;
  readonly usedArgumentIds: readonly ArgumentId[];
  /** « final » : dernier prix du client. */
  readonly status: "open" | "final" | "lost" | "signed";
  readonly lines: readonly { readonly isOwn: boolean; readonly text: string }[];
}

export interface LeagueCompany {
  readonly name: string;
  /** Chiffre d'affaires mensuel. */
  readonly revenue: Cents;
}

export interface Bulletin {
  readonly month: YearMonth;
  readonly revenue: Cents;
  readonly previousRevenue: Cents | null;
  readonly result: Cents;
  readonly verdict: MonthVerdict;
  readonly comment: string;
  readonly isRecord: boolean;
  readonly rank: number;
  readonly previousRank: number | null;
}

export interface Challenge {
  readonly id: string;
  readonly title: string;
  readonly pitch: string;
  readonly sectorId: SectorId;
  readonly legalForm: LegalForm;
  readonly region: Region;
  readonly companyName: string;
  readonly startingEquity: Euros;
  readonly reputation: number;
  readonly debts: readonly { readonly label: string; readonly amount: Euros; readonly dueInDays: number }[];
  readonly goal: string;
  readonly metric: Metric;
  readonly target: number;
  /** Mois pour trois étoiles, deux étoiles et une étoile. */
  readonly months: { readonly gold: number; readonly silver: number; readonly limit: number };
}

/** Défi de la partie ; `result` reste après la fin, et la partie peut continuer. */
export interface ChallengeRun {
  readonly id: string;
  readonly startedOn: IsoDate;
  readonly result: { readonly stars: number; readonly on: IsoDate } | null;
}

export interface Progress {
  /** Tirages séparés de ceux de l'économie et des histoires. */
  readonly rngState: number;
  /** Position dans la liste des niveaux, à partir de 0. */
  readonly level: number;
  readonly talentIds: readonly string[];
  /** Talents encore à choisir. */
  readonly pendingTalents: number;
  /** Proposition en cours ; vide si rien n'est à choisir. */
  readonly offeredTalentIds: readonly string[];
  readonly league: readonly LeagueCompany[];
  readonly bulletin: Bulletin | null;
  readonly call: PhoneCall | null;
  /** Demandes déjà appelées : un seul coup de fil par client. */
  readonly calledQuoteIds: readonly string[];
  /** null en partie libre. */
  readonly challenge: ChallengeRun | null;
}
