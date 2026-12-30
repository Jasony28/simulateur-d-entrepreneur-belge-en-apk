/** Recrutement et vie de l'équipe. */
import type { Cents, EntityId, IsoDate, Rate, TraitId } from "./game";

export type SearchChannel = "public" | "agency";
export type CareId = "coffee" | "outing" | "raise" | "course";
/** Conseil d'un candidat après l'entretien ; le salaire demandé peut alors se discuter en connaissance de cause. */
export type Eagerness = "high" | "medium" | "low";

export interface JobSearch {
  readonly wageCategoryCode: string;
  readonly workShare: Rate;
  readonly channel: SearchChannel;
  readonly answersOn: IsoDate;
}

export interface Candidate {
  readonly id: EntityId;
  readonly name: string;
  readonly wageCategoryCode: string;
  readonly workShare: Rate;
  /** Annoncées sur le CV : un indice, pas une preuve. */
  readonly experienceYears: number;
  readonly pitch: string;
  /** Caché jusqu'à l'entretien, comme les traits et la motivation. */
  readonly skill: number;
  readonly traits: readonly TraitId[];
  readonly eagerness: Eagerness;
  /** Même unité que `Employee.grossRate`, jamais sous le barème. */
  readonly askedRate: Cents;
  readonly isInterviewed: boolean;
  /** Le salaire a déjà été discuté : on ne recommence pas. */
  readonly isNegotiated: boolean;
  readonly availableUntil: IsoDate;
}

export interface Course {
  readonly employeeId: EntityId;
  readonly endsOn: IsoDate;
}

export interface People {
  /** Tirages séparés de ceux de l'économie et des histoires. */
  readonly rngState: number;
  readonly search: JobSearch | null;
  readonly candidates: readonly Candidate[];
  readonly courses: readonly Course[];
  /** Dernière fois pour chaque attention : « action » pour l'équipe, « action:travailleur » pour une personne. */
  readonly caredOn: Readonly<Record<string, IsoDate>>;
}

export interface RecruitmentConfig {
  readonly channels: readonly {
    readonly id: SearchChannel;
    /** Coût HTVA en euros. */
    readonly cost: number;
    readonly days: number;
    readonly candidates: number;
    readonly skill: { readonly min: number; readonly max: number };
  }[];
  readonly publicOffices: { readonly brussels: string; readonly flanders: string; readonly wallonia: string };
  readonly names: readonly string[];
  /** Du moins au plus expérimenté. */
  readonly pitches: { readonly junior: readonly string[]; readonly regular: readonly string[]; readonly senior: readonly string[] };
  readonly care: {
    readonly coffee: { readonly energy: number; readonly morale: number; readonly everyDays: number };
    /** Repas : TVA non récupérable, donc coût complet par personne en euros. */
    readonly outing: { readonly costPerPerson: number; readonly morale: number; readonly everyDays: number };
    readonly raise: { readonly rate: Rate; readonly morale: number; readonly everyDays: number };
    readonly course: { readonly cost: number; readonly days: number; readonly morale: number; readonly everyDays: number };
  };
}
