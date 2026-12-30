/** Grands chantiers : plusieurs mois de travail, facturés étape par étape. */
import type { Cents, CustomerKind, EntityId, IsoDate, Rate, SectorId } from "./game";

export interface ProjectPhase {
  readonly label: string;
  /** Part des heures et du prix ; la somme vaut 1. */
  readonly share: Rate;
  /** Arrêtée par les intempéries. */
  readonly isOutdoor: boolean;
}

export interface ProjectTemplate {
  readonly id: string;
  readonly sectorId: SectorId;
  /** Service dont le chantier reprend le tarif, le matériel, les autorisations et la TVA. */
  readonly serviceId: string;
  readonly title: string;
  readonly customerName: string;
  readonly customerKind: CustomerKind;
  readonly pitch: string;
  readonly months: number;
  readonly hours: number;
  readonly minimumReputation: number;
  /** Grands chantiers déjà livrés que le client exige. */
  readonly minimumDelivered: number;
  /** Correction du tarif quand les fournitures pèsent lourd. */
  readonly priceFactor: Rate;
  readonly phases: readonly ProjectPhase[];
}

export type ProjectPlan = "tight" | "normal" | "relaxed";
/** `calm` : après les missions. `steady` : ce qu'il faut pour tenir la date. `rush` : le chantier d'abord. */
export type ProjectPace = "calm" | "steady" | "rush";

export interface ProjectRun {
  readonly templateId: string;
  readonly contractId: EntityId;
  readonly pace: ProjectPace;
  /** Étape en cours, à partir de 0. */
  readonly phase: number;
  /** HTVA déjà facturé, hors acompte. */
  readonly invoiced: Cents;
  /** Dernière étape qui a connu son imprévu. */
  readonly troubledPhase: number;
  readonly troubleIds: readonly string[];
}

export interface DeliveredProject {
  readonly templateId: string;
  readonly deliveredOn: IsoDate;
  readonly isOnTime: boolean;
}

export interface Projects {
  /** Tirages propres aux chantiers : le hasard du reste de la partie n'en dépend pas. */
  readonly rngState: number;
  readonly offer: { readonly templateId: string; readonly validUntil: IsoDate } | null;
  readonly nextOfferOn: IsoDate;
  readonly run: ProjectRun | null;
  readonly delivered: readonly DeliveredProject[];
}
