/** Note de qualité par chantier, visites surprises et rotations du samedi. */
import type { CleaningConfig, PaceId } from "../../types/cleaning";
import type { ClientContract, GameState } from "../../types/game";
import { businessDaysIn, daysBetween, isBusinessDay, monthOf, yearMonthOf } from "../calendar";
import { activityIn, addQualifiedOpportunity, customerName, monthlyTargetHours } from "../contracts";
import { raiseTemplateEvent } from "../eventTemplates";
import { isInCrisis } from "../pacing";
import { changeReputation, raiseEvent, type EngineConfig } from "../state";
import { addToLog, contextOf, ownsAsset, profileOf, rollCleaning, runningSites, updateCleaning, updateSite, visitsPerMonth, type RunningSite } from "./core";
import { assignedStaff, isRotationDay, travelPlan } from "./planning";
import { siteHours, usefulGear } from "./quote";
import { rangeOf } from "./supplies";
import { averageStrain, missingCertifications, NEUTRAL_STRAIN, saturdayCrew } from "./workforce";

const MAXIMUM_GEAR_QUALITY = 8;
/** Points de seuil en plus par point de sévérité du client. */
const STRICTNESS_POINTS = 20;
const SHORT_SATURDAY = "Samedi trop court";
const VISIT_SPACING = { calm: 10, crisis: 28 };
const BUSINESS_DAYS_PER_MONTH = 21;

interface QualityFactor {
  readonly label: string;
  readonly points: number;
}

/** Ce qui fait la note d'un chantier, facteur par facteur. */
export function qualityFactors(state: GameState, running: RunningSite, config: EngineConfig): readonly QualityFactor[] {
  const context = contextOf(state, config);
  if (context === null) return [];
  const { cleaning, deep } = context;
  const { quality } = deep.settings;
  const { contract, site, service } = running;
  const team = assignedStaff(state, contract);
  const strain = team.length === 0 ? averageStrain(state) : team.reduce((total, { id }) => total + profileOf(state, id).strain, 0) / team.length;
  const gear = usefulGear(state, site, deep).reduce((total, item) => total + item.quality, 0);
  const missing = missingCertifications(state, running).length;
  const lacksGear = service.recommendedAssetIds.some((id) => !ownsAsset(state, id));
  return [
    { label: "Base", points: quality.base },
    { label: "Rythme", points: deep.paces.find(({ id }) => id === site.pace)?.quality ?? 0 },
    { label: "Matériel", points: Math.min(MAXIMUM_GEAR_QUALITY, gear) + (lacksGear ? quality.missingGear : 0) },
    { label: "Produits", points: rangeOf(deep, cleaning.range).quality },
    { label: "Formations", points: service.certificationIds.length === 0 ? 0 : missing > 0 ? quality.uncertified : quality.certified },
    { label: "Équipe dédiée", points: team.length > 0 ? quality.dedicatedTeam : 0 },
    { label: "Suivi du pointage", points: cleaning.clocking === "software" ? quality.software : 0 },
    { label: "Fatigue de l'équipe", points: -(strain - NEUTRAL_STRAIN) * quality.strainWeight },
    { label: "Heures manquantes", points: -shortfall(state, running, config) * quality.shortfallWeight },
    { label: "Incidents et visites", points: site.qualityMemory },
  ];
}

/** Part des heures en retard ce mois-ci sur ce qui aurait déjà dû être fait. */
function shortfall(state: GameState, { contract, site }: RunningSite, config: EngineConfig): number {
  if (contract.billing !== "monthly_recurring" || contract.startsOn > state.currentDate) return 0;
  const month = yearMonthOf(state.currentDate);
  const from = contract.startsOn > `${month}-01` ? contract.startsOn : `${month}-01`;
  const target = monthlyTargetHours(contract, state.currentDate, config);
  if (target <= 0) return 0;
  const done = businessDaysIn(from, state.currentDate, config.law);
  // Le contrat remet ses heures à zéro en facturant ; le relevé du chantier, seulement après la note du mois.
  const worked = Math.max(contract.completedHours, site.log.workedHours);
  const total = Math.max(1, businessDaysIn(from, `${month}-31`, config.law));
  return Math.min(1, Math.max(0, (target * Math.min(1, done / total) - worked) / target));
}

const clampQuality = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));

export const currentQuality = (state: GameState, running: RunningSite, config: EngineConfig): number =>
  clampQuality(qualityFactors(state, running, config).reduce((total, { points }) => total + points, 0));

/** Note exigée par ce client : un cabinet médical pardonne moins qu'un bureau. */
export const requiredQuality = ({ service }: Pick<RunningSite, "service">, deep: CleaningConfig): number =>
  Math.round(deep.settings.quality.low + (service.strictness - 1) * STRICTNESS_POINTS);

export function averageSiteQuality(state: GameState, config: EngineConfig): number | null {
  const context = contextOf(state, config);
  const sites = context === null ? [] : runningSites(state, context.deep);
  return sites.length === 0 ? null : Math.round(sites.reduce((total, running) => total + currentQuality(state, running, config), 0) / sites.length);
}

/** Action du joueur : change le rythme d'un chantier en cours. */
export function setSitePace(state: GameState, contractId: string, pace: PaceId, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const contract = state.contracts.find(({ id }) => id === contractId);
  const site = contract?.quoteId == null ? undefined : context?.cleaning.sites[contract.quoteId];
  if (context === null || contract === undefined || site === undefined || contract.billing !== "monthly_recurring") return state;
  const next = { ...site, pace };
  const changed = updateSite(state, site.quoteId, () => next);
  return {
    ...changed,
    contracts: changed.contracts.map((item) => (item.id === contractId ? { ...item, requiredHours: siteHours(state, next, context.deep) } : item)),
  };
}

/** Fin de mois : la note du chantier est relevée et pèse sur la satisfaction du client. */
export function reviewSiteQuality(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  return runningSites(state, context.deep).reduce((current, running) => {
    const quality = currentQuality(state, running, config);
    const gap = quality - requiredQuality(running, context.deep);
    const change = Math.max(-6, Math.min(3, gap / 4));
    return {
      ...updateSite(current, running.site.quoteId, (site) => ({ ...site, quality, qualityMemory: Math.round(site.qualityMemory * 5) / 10 })),
      contracts: current.contracts.map((contract) =>
        contract.id === running.contract.id ? { ...contract, quality: clampQuality(contract.quality + change) } : contract,
      ),
    };
  }, state);
}

/** Un jour ouvrable, parfois une visite sans prévenir. */
export function rollSurpriseVisits(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isBusinessDay(state.currentDate, config.law)) return state;
  if (state.events.some(({ severity, raisedOn }) => severity === "critical" && raisedOn === state.currentDate)) return state;
  const { quality } = context.deep.settings;
  const sites = runningSites(state, context.deep);
  const [visited, rolled] = rollCleaning(state, (dice) =>
    sites.find(({ service }) => dice.roll() < service.visitProbability / BUSINESS_DAYS_PER_MONTH),
  );
  if (visited === undefined) return rolled;
  return visitSite(rolled, visited, quality, config);
}

function visitSite(state: GameState, running: RunningSite, { high, visitReputation, referralProbability }: CleaningConfig["settings"]["quality"], config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const { contract, site } = running;
  const score = currentQuality(state, running, config);
  const name = customerName(state, contract.customerId);
  if (score >= high) {
    const pleased = changeReputation(
      { ...state, contracts: state.contracts.map((item) => (item.id === contract.id ? { ...item, quality: clampQuality(item.quality + 5) } : item)) },
      visitReputation,
    );
    const [isReferred, rolled] = rollCleaning(pleased, (dice) => dice.roll() < referralProbability);
    return raiseEvent(isReferred ? addQualifiedOpportunity(rolled, config) : rolled, {
      kind: "good_news",
      severity: "info",
      title: "Visite surprise réussie",
      body: `${name} est passé sans prévenir. Note : ${score} sur 100.${isReferred ? " Vous êtes recommandé : une demande arrive." : ""}`,
      relatedEntityId: contract.id,
    });
  }
  if (score >= requiredQuality(running, context.deep)) {
    return raiseEvent(state, {
      kind: "sector_specific",
      severity: "info",
      title: "Visite surprise",
      body: `${name} est passé sans prévenir. Note : ${score} sur 100. Correct, sans plus.`,
      relatedEntityId: contract.id,
    });
  }
  const spacing = isInCrisis(state) ? VISIT_SPACING.crisis : VISIT_SPACING.calm;
  const isRecent = state.events.some(
    ({ templateId, raisedOn }) => templateId === "site_visit_bad" && daysBetween(raisedOn, state.currentDate) < spacing,
  );
  // Deux reproches trop proches : le second reste une plainte, sans arrêter la partie.
  const logged = addToLog(state, site.quoteId, { complaints: 1 });
  if (isRecent) {
    return updateSite(logged, site.quoteId, (current) => ({ ...current, qualityMemory: Math.max(-20, current.qualityMemory - 2) }));
  }
  return raiseTemplateEvent(logged, "site_visit_bad", contract.id, name, config);
}

interface RotationPlan {
  readonly sites: number;
  readonly neededHours: number;
  readonly crew: number;
  readonly availableHours: number;
}

/** Charge d'un samedi de changement de locataires face aux personnes disponibles. */
export function rotationPlan(state: GameState, config: EngineConfig): RotationPlan {
  const context = contextOf(state, config);
  if (context === null) return { sites: 0, neededHours: 0, crew: 0, availableHours: 0 };
  const { deep } = context;
  const travel = travelPlan(state, deep);
  const sites = runningSites(state, deep).filter(({ site }) => site.slot === "weekend");
  const season = (contract: ClientContract): number => activityIn(contract, monthOf(state.currentDate), config);
  const neededHours = sites.reduce(
    (total, { contract, site }) =>
      total + (contract.requiredHours * season(contract)) / Math.max(1, visitsPerMonth(site)) + (travel.get(contract.id)?.minutesPerVisit ?? 0) / 60,
    0,
  );
  const crew = saturdayCrew(state, sites.map(({ contract }) => contract), context);
  return { sites: sites.length, neededHours, crew, availableHours: crew * deep.settings.planning.rotationWindowHours };
}

/** Le samedi, tout doit être prêt entre un départ et une arrivée. */
export function runRotations(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isRotationDay(state.currentDate)) return state;
  const { sites, neededHours, availableHours } = rotationPlan(state, config);
  if (sites === 0) return state;
  const missing = Math.max(0, 1 - availableHours / neededHours);
  const counters = { ...context.cleaning.counters, rotations: context.cleaning.counters.rotations + Math.round(sites * (1 - missing)) };
  const counted = updateCleaning(state, { counters });
  if (missing === 0) return counted;
  const loss = context.deep.settings.planning.rotationQualityLoss * Math.min(1, missing * 2);
  const weekend = runningSites(state, context.deep).filter(({ site }) => site.slot === "weekend");
  const late = weekend.reduce(
    (current, { site }) =>
      updateSite(addToLog(current, site.quoteId, missing > 0.25 ? { complaints: 1 } : {}), site.quoteId, (item) => ({
        ...item,
        qualityMemory: Math.max(-25, item.qualityMemory + loss),
      })),
    counted,
  );
  // Un avertissement par quinzaine suffit : les suivants se lisent dans l'audit.
  const isRecent = state.events.some(({ title, raisedOn }) => title === SHORT_SATURDAY && daysBetween(raisedOn, state.currentDate) < 14);
  if (isRecent) return late;
  return raiseEvent(late, {
    kind: "sector_specific",
    severity: "warning",
    title: SHORT_SATURDAY,
    body: `Il manquait ${Math.ceil(neededHours - availableHours)} heures pour préparer ${sites > 1 ? `les ${sites} gîtes` : "le gîte"} avant 16 h. Des locataires ont attendu devant la porte.`,
    relatedEntityId: null,
  });
}
