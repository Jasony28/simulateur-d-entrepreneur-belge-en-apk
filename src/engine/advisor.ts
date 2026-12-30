/** « À faire maintenant » : le geste le plus utile du moment, un seul à la fois. */
import type { GameState, Quote } from "../types/game";
import { missingAssets } from "./assets";
import { isEmployedOn } from "./belgianPayroll";
import { nextCollectionStep, nextStepAllowedOn, remindable } from "./collections";
import { isFeasible, ongoingContracts, openOpportunities, serviceOf, workload } from "./contracts";
import { currentMonthPayroll, forecastCash } from "./forecast";
import { EXHAUSTION_ENERGY, isOwnerOff } from "./life";
import { missingPermits, permitObstacle } from "./mechanics";
import { isAwaitingAnswer } from "./pacing";
import { currentStaff, isAtWork } from "./staffing";
import type { EngineConfig } from "./state";

export type AdviceTarget = "event" | "talent" | "contracts" | "team" | "bank" | "rest" | "remind";

export interface Advice {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** null quand il suffit de laisser passer le temps. */
  readonly target: AdviceTarget | null;
  readonly eventId?: string;
  /** Service visé par le conseil « s'équiper ». */
  readonly serviceId?: string;
}

/** Sous ce taux d'occupation, il reste de la place pour un contrat. */
const COMFORTABLE_LOAD = 0.85;
const HIRING_LOAD = 0.8;
const OVERLOAD = 1.1;
/** Au-delà, un véhicule n'accepte plus de tournée. */
const VEHICLE_LOAD = 0.7;
/** Un salaire et ses cotisations se paient bien avant la première facture. */
const CASH_TO_HIRE = 1_200_000;
/** Mois de salaires actuels à garder en plus avant d'engager encore. */
const PAYROLL_MONTHS_IN_RESERVE = 2;
const CASH_TO_ADVERTISE = 400_000;
const CASH_TO_EQUIP = 800_000;

/** Part des heures disponibles déjà vendues. */
export function loadRatio(state: GameState, config: EngineConfig): number {
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(state, config);
  return weeklyCapacityHours <= 0 ? (weeklyCommittedHours > 0 ? OVERLOAD + 1 : 0) : weeklyCommittedHours / weeklyCapacityHours;
}

const sumOf = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
const plural = (count: number, one: string, many: string): string => (count > 1 ? `${count} ${many}` : one);

/** Charge à prévoir : le mois le plus rempli compte, pas seulement celui-ci. */
function expectedLoad(state: GameState, config: EngineConfig): number {
  const { weeklyCapacityHours, weeklyCommittedHours, peakWeeklyHours } = workload(state, config);
  const committed = Math.max(weeklyCommittedHours, peakWeeklyHours);
  return weeklyCapacityHours <= 0 ? (committed > 0 ? OVERLOAD + 1 : 0) : committed / weeklyCapacityHours;
}

const drafts = (state: GameState): readonly Quote[] => openOpportunities(state).filter(({ status }) => status === "draft");

/** Demandes que l'on peut servir : matériel et accès en ordre, et un véhicule encore libre. */
export function servableRequests(state: GameState, config: EngineConfig): number {
  const { fleet } = workload(state, config);
  const busy = fleet.filter((load) => load.weeklyCommittedHours > load.weeklyCapacityHours * VEHICLE_LOAD).map(({ assetTemplateId }) => assetTemplateId);
  return drafts(state).filter((quote) => {
    const service = serviceOf(quote.serviceTemplateId, config);
    return service !== undefined && isFeasible(state, service, config) && !service.requiredAssetTemplateIds.some((id) => busy.includes(id));
  }).length;
}

/** Conseils sur l'équipe, les demandes et le matériel : ce qui fait grandir l'entreprise. */
function growthAdvice(state: GameState, config: EngineConfig, isAtRisk: boolean): Advice | null {
  const { availableCash } = state.finances;
  const load = expectedLoad(state, config);
  const requests = servableRequests(state, config);
  if (requests > 0 && load < COMFORTABLE_LOAD) {
    const isFirst = ongoingContracts(state).length === 0;
    return {
      id: "quote",
      title: isFirst ? "Décrocher un premier contrat" : "Répondre aux demandes",
      body: `${plural(requests, "Un client attend", "clients attendent")} un prix. ${isFirst ? "Sans contrat, l'argent ne fait que sortir." : "Il vous reste des heures à vendre."}`,
      target: "contracts",
    };
  }
  if (isAtRisk) return null;
  if (load < COMFORTABLE_LOAD && availableCash > CASH_TO_EQUIP) {
    for (const { serviceTemplateId } of drafts(state)) {
      const service = serviceOf(serviceTemplateId, config);
      if (service === undefined || isFeasible(state, service, config)) continue;
      const permits = missingPermits(state, service, config);
      if (permits.some((permit) => permitObstacle(state, permit, config) !== null)) continue;
      const missing = [...missingAssets(state, service, config), ...permits].map(({ label }) => label);
      return {
        id: "equip",
        title: "S'équiper pour une demande",
        body: `${service.label} : il vous manque ${missing.join(", ")}. Comparez le coût au prix demandé.`,
        target: "contracts",
        serviceId: service.id,
      };
    }
  }
  // Un jour de pluie ou d'absence, la capacité du jour sous-estime l'équipe : on ne conseille d'engager que face à une équipe complète.
  const isTeamComplete = currentStaff(state).length === state.employees.length && currentStaff(state).every((employee) => isAtWork(employee, state.currentDate));
  if (load <= HIRING_LOAD || !isTeamComplete) return null;
  const payroll = currentMonthPayroll(state, config);
  const monthlyPayroll = payroll.netWages + payroll.withholdingTax + payroll.socialSecurity;
  if (availableCash > CASH_TO_HIRE + monthlyPayroll * PAYROLL_MONTHS_IN_RESERVE) {
    const { fleet } = workload(state, config);
    // Un chauffeur sans véhicule reste au dépôt ; vous conduisez le premier.
    if (fleet.length > 0 && sumOf(fleet.map(({ count }) => count)) <= state.employees.length + 1) {
      return { id: "vehicle", title: "Un véhicule de plus", body: "Vos tournées sont pleines. Il faut un véhicule avant d'engager son chauffeur.", target: "contracts" };
    }
    return { id: "hire", title: "Trouver des bras", body: "Vos heures sont presque toutes vendues, et vous avez de quoi payer un salaire.", target: "team" };
  }
  return load > OVERLOAD
    ? { id: "overload", title: "Ne signez plus rien", body: "Trop d'heures vendues, trop peu d'argent pour engager. Sous-traitez ou patientez.", target: null }
    : null;
}

export function nextAdvice(state: GameState, config: EngineConfig): Advice | null {
  const { employees, currentDate, life, progress, company } = state;
  if (company.status === "bankrupt" || company.status === "closed") return null;
  const pending = state.events.find((event) => isAwaitingAnswer(state, event));
  if (pending !== undefined) {
    return { id: "decide", title: pending.title, body: "Quelqu'un attend votre réponse.", target: "event", eventId: pending.id };
  }
  const undeclared = employees.find((employee) => employee.dimonaFiledOn === null && isEmployedOn(employee, currentDate));
  if (undeclared !== undefined) {
    return { id: "dimona", title: `Déclarer ${undeclared.name}`, body: "Sans Dimona, un contrôle coûte très cher.", target: "team" };
  }
  if (progress.offeredTalentIds.length > 0) {
    return { id: "talent", title: "Choisir un talent", body: "Votre entreprise a gagné un niveau. Le bonus dure toute la partie.", target: "talent" };
  }
  const late = state.invoices.filter(
    (invoice) => invoice.status === "overdue" && nextCollectionStep(invoice) !== null && nextStepAllowedOn(invoice) <= currentDate,
  ).length;
  const reminders = remindable(state).length;
  if (reminders > 0) {
    return { id: "late", title: "Relancer les retardataires", body: `${plural(reminders, "Une facture est échue", "factures sont échues")}. Demander ne coûte rien.`, target: "remind" };
  }
  if (late > 0) {
    return { id: "late", title: "Hausser le ton", body: `${plural(late, "Un client ignore", "clients ignorent")} votre rappel. Reste la mise en demeure.`, target: "contracts" };
  }
  const isAtRisk = forecastCash(state, config).risk === "high";
  const growth = growthAdvice(state, config, isAtRisk);
  if (growth !== null) return growth;
  if (isAtRisk) {
    return { id: "cash", title: "Le compte va passer dans le rouge", body: "Demandez un crédit, étalez une dette ou réduisez les frais.", target: "bank" };
  }
  if (life.energy < EXHAUSTION_ENERGY && !isOwnerOff(state, currentDate)) {
    return { id: "rest", title: "Souffler un peu", body: "Fatigué, vous négociez moins bien et vous oubliez des choses.", target: "rest" };
  }
  const isFull = expectedLoad(state, config) >= COMFORTABLE_LOAD;
  if (!isFull && !isAtRisk && state.clientele.ads.length === 0 && state.finances.availableCash > CASH_TO_ADVERTISE) {
    return { id: "advertise", title: "Se faire connaître", body: "Votre agenda a des trous et votre compte respire. Une publicité amènerait des demandes.", target: "contracts" };
  }
  return {
    id: "wait",
    title: isFull ? "Votre agenda est bien rempli" : "Laisser tourner la boutique",
    body: isFull ? "Avancez et mettez de côté : engager demande une réserve." : "Avancez : de nouvelles demandes arriveront.",
    target: null,
  };
}
