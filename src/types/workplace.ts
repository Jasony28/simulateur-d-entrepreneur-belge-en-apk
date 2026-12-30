/** Aménagements des locaux et chien de la maison. */
import type { Cents, IsoDate } from "./game";

export type FittingId = "coffee" | "flowers" | "sign" | "racks" | "kicker" | "dog" | "lockers" | "workshop" | "meeting";

/** Points pour moral et réputation, taux pour les autres (−0,15 = −15 %). */
export type FittingEffectKind =
  | "morale" | "reputation" | "demand" | "acceptance" | "productivity" | "sickness" | "maintenance" | "breakdown";

export interface FittingTemplate {
  readonly id: FittingId;
  readonly title: string;
  readonly description: string;
  /** Coûts HTVA en euros. */
  readonly price: number;
  readonly monthly: number;
  /** Taille de locaux exigée, comme `companyStage`. */
  readonly stage: number;
  readonly effects: readonly { readonly kind: FittingEffectKind; readonly value: number }[];
}

export interface Fitting {
  readonly id: FittingId;
  readonly boughtOn: IsoDate;
  readonly price: Cents;
  /** 0 pour un petit achat, passé en charge le jour même. */
  readonly bookValue: Cents;
}

export interface Dog {
  readonly name: string;
  readonly pettedOn: IsoDate | null;
  readonly pets: number;
}

export interface Workplace {
  readonly fittings: readonly Fitting[];
  readonly dog: Dog | null;
}

export interface WorkplaceConfig {
  readonly depreciationMonths: number;
  /** En euros : en dessous, l'achat est une charge et non un investissement. */
  readonly expensedBelow: number;
  readonly stageTitles: readonly string[];
  readonly fittings: readonly FittingTemplate[];
  readonly dog: {
    readonly names: readonly string[];
    readonly energy: number;
    readonly everyDays: number;
    readonly moments: readonly string[];
  };
}
