/** Publicité, avis en ligne et anciens clients. */
import type { Cents, Customer, EntityId, IsoDate, Rate } from "./game";

export type AdId = "website" | "online_ads" | "flyers" | "lettering" | "sponsoring";
export type ReplyId = "tact" | "gesture" | "irony";

export interface AdTemplate {
  readonly id: AdId;
  readonly title: string;
  readonly description: string;
  /** Coûts HTVA en euros. */
  readonly setup: number;
  readonly monthly: number;
  /** Durée de l'effet ; null = tant que le joueur ne l'arrête pas. */
  readonly days: number | null;
  /** S'ajoute aux demandes de devis (0,2 = +20 %). */
  readonly demand: Rate;
  /** S'ajoute aux chances que le client signe : une enseigne connue rassure. */
  readonly trust: Rate;
  readonly reputation: number;
  readonly needsVehicle: boolean;
}

export interface RunningAd {
  readonly id: AdId;
  readonly startedOn: IsoDate;
  readonly until: IsoDate | null;
}

export interface Review {
  readonly id: EntityId;
  readonly customerName: string;
  readonly on: IsoDate;
  /** 1 à 5. */
  readonly stars: number;
  readonly text: string;
  readonly price: Cents;
  readonly reply: { readonly id: ReplyId; readonly outcome: string } | null;
}

/** Client déjà servi : on peut le rappeler s'il a été content. */
export interface Contact {
  readonly customer: Customer;
  readonly stars: number;
  readonly serviceId: string;
  /** Première livraison : un client servi souvent reste joignable. */
  readonly servedOn: IsoDate;
  readonly calledOn: IsoDate | null;
}

export interface Clientele {
  /** Tirages séparés de ceux de l'économie et des histoires. */
  readonly rngState: number;
  readonly ads: readonly RunningAd[];
  /** Du plus ancien au plus récent. */
  readonly reviews: readonly Review[];
  readonly contacts: readonly Contact[];
  /** Contrats déjà jugés par leur client et encore en mémoire. */
  readonly judgedIds: readonly EntityId[];
  /** Rappels qui ont donné une nouvelle demande. */
  readonly comebacks: number;
  readonly lastCall: { readonly name: string; readonly isInterested: boolean; readonly text: string } | null;
}

export interface ClienteleConfig {
  readonly ads: readonly AdTemplate[];
  readonly reviews: Readonly<Record<"1" | "2" | "3" | "4" | "5", readonly string[]>>;
  readonly lateReviews: readonly string[];
  readonly replies: readonly {
    readonly id: ReplyId;
    readonly label: string;
    readonly detail: string;
    readonly success: Rate;
    readonly won: string;
    readonly lost: string;
  }[];
  readonly calls: { readonly yes: readonly string[]; readonly no: readonly string[] };
}
