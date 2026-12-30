/** Grands chantiers : offre, signature, étapes facturées, imprévus et réception. */
import projectEvents from "../data/projectEvents.json";
import { projectTemplates } from "../data/projects";
import type { Cents, ClientContract, Customer, GameState, IsoDate, JobQuantities, Rate, ServiceTemplate } from "../types/game";
import type { ProjectPace, ProjectPhase, ProjectPlan, ProjectRun, Projects, ProjectTemplate } from "../types/projects";
import { addDays, businessDaysIn, daysBetween, nextBusinessDay } from "./calendar";
import { countMission } from "./career";
import { recordRevenue } from "./cleaning/audit";
import { customerName, estimatedCost, invoiceExtraWork, isFeasible, legalVatTreatment, loseContract, replaceContract, roundPrice, serviceOf } from "./contracts";
import { raiseTemplateEvent } from "./eventTemplates";
import { directCosts } from "./mechanics";
import { applyRate, toCents } from "./money";
import { createDice } from "./random";
import { buyOnCredit, changeReputation, raiseEvent, refreshCashPosition, type EngineConfig } from "./state";
import { changeMorale } from "./team";

const FIRST_OFFER_DAYS = 45;
const OFFER_VALIDITY_DAYS = 45;
const DAYS_BETWEEN_OFFERS = { min: 30, max: 75 };
const START_DELAY_DAYS = 14;
const DAYS_PER_MONTH = 30.4;
const DEPOSIT_RATE: Rate = 0.1;
/** Un grand chantier se négocie un peu sous le tarif d'une petite mission. */
const VOLUME_PRICE: Rate = 0.96;
const RELIABILITY = 0.85;
/** L'imprévu tombe au milieu de l'étape, deux fois sur trois. */
const TROUBLE_PROBABILITY = 0.65;
const PENALTY_PER_WEEK: Rate = 0.01;
/** Avec l'acompte, jamais plus que la dernière étape. */
const MAXIMUM_PENALTY: Rate = 0.05;
const EARLY_DAYS = 14;
const EARLY_BONUS: Rate = 0.02;
/** Au-delà, le client fait terminer par un concurrent. */
export const MAXIMUM_DELAY_DAYS = 120;

export const PLANS: Readonly<Record<ProjectPlan, { readonly time: Rate; readonly price: Rate }>> = {
  tight: { time: 0.8, price: 1.08 },
  normal: { time: 1, price: 1 },
  relaxed: { time: 1.25, price: 0.94 },
};
const PACE_FACTORS: Readonly<Record<ProjectPace, number>> = { calm: 1, steady: 1.1, rush: 2 };

export const projectTemplateOf = (id: string | undefined): ProjectTemplate | undefined => projectTemplates.find((item) => item.id === id);

/** Une entreprise déjà installée voit arriver sa première offre quelques jours après la mise à jour. */
export const createProjects = (seed: number, foundedOn: IsoDate, today: IsoDate): Projects => {
  const first = addDays(foundedOn, FIRST_OFFER_DAYS);
  const soon = addDays(today, 3);
  return { rngState: seed, offer: null, nextOfferOn: first > soon ? first : soon, run: null, delivered: [] };
};

const updateProjects = (state: GameState, changes: Partial<Projects>): GameState => ({ ...state, projects: { ...state.projects, ...changes } });

// ---------------------------------------------------------------------------
// Offres
// ---------------------------------------------------------------------------

const templatesFor = ({ company }: GameState): readonly ProjectTemplate[] => projectTemplates.filter(({ sectorId }) => sectorId === company.sectorId);

/** Réputation qui ouvre le plus petit chantier du métier. */
export const reputationForProjects = (state: GameState): number => Math.min(...templatesFor(state).map(({ minimumReputation }) => minimumReputation));

/** Chaque matin : une offre expire ou arrive. Un seul grand chantier à la fois. */
export function offerProjects(state: GameState): GameState {
  const { offer, run, nextOfferOn, delivered, rngState } = state.projects;
  const { currentDate, company } = state;
  if (offer !== null) {
    if (offer.validUntil >= currentDate) return state;
    const dice = createDice(rngState);
    const next = addDays(currentDate, dice.integer(DAYS_BETWEEN_OFFERS));
    return updateProjects(state, { offer: null, nextOfferOn: next, rngState: dice.state() });
  }
  if (run !== null || currentDate < nextOfferOn || company.status !== "active") return state;
  const open = templatesFor(state).filter(({ minimumReputation, minimumDelivered }) => company.reputation >= minimumReputation && delivered.length >= minimumDelivered);
  const fresh = open.filter(({ id }) => !delivered.some(({ templateId }) => templateId === id));
  const dice = createDice(rngState);
  const template = dice.pick(fresh.length > 0 ? fresh : open);
  if (template === undefined) return state;
  return updateProjects(state, { offer: { templateId: template.id, validUntil: addDays(currentDate, OFFER_VALIDITY_DAYS) }, rngState: dice.state() });
}

export interface ProjectTerms {
  readonly template: ProjectTemplate;
  readonly service: ServiceTemplate;
  readonly netPrice: Cents;
  readonly deposit: Cents;
  readonly estimatedCost: Cents;
  readonly quantities: JobQuantities;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
  readonly weeklyHours: number;
}

/** Prix, dates et charge de l'offre du moment ; null sans offre. */
export function projectTerms(state: GameState, plan: ProjectPlan, config: EngineConfig): ProjectTerms | null {
  const template = projectTemplateOf(state.projects.offer?.templateId);
  const service = template && serviceOf(template.serviceId, config);
  if (template === undefined || service === undefined) return null;
  const { hours, months, priceFactor } = template;
  const { time, price } = PLANS[plan];
  const scale = hours / service.labourHours.max;
  const marketPrice = toCents(service.marketPrice.max) * scale * VOLUME_PRICE * priceFactor * state.wageIndexFactor;
  const quantities: JobQuantities = {
    kilometres: Math.round((service.kilometres?.max ?? 0) * scale),
    wasteTonnes: Math.round((service.wasteTonnes?.max ?? 0) * scale),
  };
  const netPrice = roundPrice(marketPrice * price);
  const startsOn = nextBusinessDay(addDays(state.currentDate, START_DELAY_DAYS), config.law);
  const days = Math.round(months * DAYS_PER_MONTH * time);
  return {
    template,
    service,
    netPrice,
    deposit: applyRate(netPrice, DEPOSIT_RATE),
    estimatedCost: estimatedCost(state, service, hours, netPrice, quantities, config),
    quantities,
    startsOn,
    endsOn: addDays(startsOn, days),
    weeklyHours: hours / (days / 7),
  };
}

export const declineProject = (state: GameState): GameState => {
  if (state.projects.offer === null) return state;
  const dice = createDice(state.projects.rngState);
  return updateProjects(state, { offer: null, nextOfferOn: addDays(state.currentDate, dice.integer(DAYS_BETWEEN_OFFERS)), rngState: dice.state() });
};

/** Action du joueur : signe le chantier et facture l'acompte. */
export function signProject(state: GameState, plan: ProjectPlan, config: EngineConfig): GameState {
  const terms = projectTerms(state, plan, config);
  if (terms === null || state.projects.run !== null || !isFeasible(state, terms.service, config)) return state;
  const { template, service, netPrice, deposit, quantities, startsOn, endsOn } = terms;
  const customer: Customer = {
    id: `customer-${state.nextId}`,
    name: template.customerName,
    kind: template.customerKind,
    isVatRegistered: template.customerKind === "business",
    countryCode: config.law.meta.country,
    paymentReliability: RELIABILITY,
  };
  // Construction neuve ou bâtiment public : jamais le taux réduit de rénovation.
  const dwellingAgeYears = null;
  const contract: ClientContract = {
    id: `contract-${state.nextId + 1}`,
    quoteId: null,
    customerId: customer.id,
    serviceTemplateId: service.id,
    status: "planned",
    billing: "milestones",
    startsOn,
    endsOn,
    netPrice,
    vatTreatment: legalVatTreatment(state, customer, service, dwellingAgeYears, config),
    paymentTermDays: config.law.invoicing.defaultPaymentTermDays.value,
    assignedEmployeeIds: [],
    assignedAssetIds: [],
    requiredHours: template.hours,
    completedHours: 0,
    quality: 70,
    nextInvoiceOn: null,
    quantities,
    dwellingAgeYears,
    depositInvoiced: deposit,
    hasIndexation: false,
    fuelPriceAtSignature: null,
    priceRatio: 1,
    reworkHours: null,
  };
  const added: GameState = {
    ...state,
    nextId: state.nextId + 2,
    customers: [...state.customers, customer],
    contracts: [...state.contracts, contract],
    projects: {
      ...state.projects,
      offer: null,
      run: { templateId: template.id, contractId: contract.id, pace: "steady", phase: 0, invoiced: 0, troubledPhase: -1, troubleIds: [] },
    },
  };
  const announced = raiseEvent(added, {
    kind: "quote_signed",
    severity: "info",
    title: "Grand chantier signé",
    body: `${customer.name} : ${template.title}.`,
    amount: netPrice,
    relatedEntityId: contract.id,
    voicemailTriggerId: "client_quote_signed",
  });
  return refreshCashPosition(invoiceExtraWork(announced, contract.id, deposit, config));
}

// ---------------------------------------------------------------------------
// Travail
// ---------------------------------------------------------------------------

const runOf = ({ projects }: GameState, contract: Pick<ClientContract, "id">): ProjectRun | null =>
  projects.run?.contractId === contract.id ? projects.run : null;

const phasesOf = (run: ProjectRun | null): readonly ProjectPhase[] => projectTemplateOf(run?.templateId)?.phases ?? [];

/** Le travail du jour se fait-il dehors ? Un grand chantier change d'étape, donc de réponse. */
export function worksOutdoors(state: GameState, contract: ClientContract, config: EngineConfig): boolean {
  const run = runOf(state, contract);
  return phasesOf(run)[run?.phase ?? 0]?.isOutdoor ?? serviceOf(contract.serviceTemplateId, config)?.isOutdoor === true;
}

/** Rang d'un contrat dans la journée : réguliers, grand chantier, missions par échéance ; au ralenti, le chantier passe dernier. */
export function workRank(state: GameState, contract: ClientContract): string {
  const run = runOf(state, contract);
  if (run === null) return contract.endsOn ?? "";
  return run.pace === "calm" ? "9999" : "0000";
}

/** Heures que le grand chantier absorbe au plus aujourd'hui, selon son rythme et la date promise. */
export function projectHoursToday(state: GameState, contract: ClientContract, hoursLeft: number, config: EngineConfig): number {
  const run = runOf(state, contract);
  if (run === null || contract.endsOn === null || contract.endsOn <= state.currentDate) return hoursLeft;
  const daysLeft = Math.max(1, businessDaysIn(state.currentDate, contract.endsOn, config.law));
  return Math.min(hoursLeft, Math.max(1, (hoursLeft / daysLeft) * PACE_FACTORS[run.pace]));
}

export const setProjectPace = (state: GameState, pace: ProjectPace): GameState =>
  state.projects.run === null || state.projects.run.pace === pace ? state : updateProjects(state, { run: { ...state.projects.run, pace } });

/** Avenant ou imprévu : prix, travail et date changent pour ce qui reste. */
export function changeProject(
  state: GameState,
  contractId: string,
  { price, hours, days }: { readonly price: Rate; readonly hours: Rate; readonly days: number },
): GameState {
  const contract = state.contracts.find(({ id }) => id === contractId);
  if (contract === undefined || runOf(state, contract) === null || contract.endsOn === null) return state;
  const moved = addDays(contract.endsOn, days);
  return replaceContract(state, {
    ...contract,
    netPrice: roundPrice(contract.netPrice * (1 + price)),
    requiredHours: Math.round(contract.requiredHours * (1 + hours)),
    endsOn: moved > state.currentDate ? moved : contract.endsOn,
  });
}

// ---------------------------------------------------------------------------
// Étapes
// ---------------------------------------------------------------------------

const shareUntil = (phases: readonly ProjectPhase[], count: number): Rate => phases.slice(0, count).reduce((total, { share }) => total + share, 0);

/** Chaque soir : fin d'étape, imprévu, réception ou rupture. */
export function runProjects(state: GameState, config: EngineConfig): GameState {
  const { run } = state.projects;
  if (run === null) return state;
  const contract = state.contracts.find(({ id }) => id === run.contractId);
  const template = projectTemplateOf(run.templateId);
  if (contract === undefined || template === undefined || (contract.status !== "planned" && contract.status !== "active")) {
    return closeRun(state);
  }
  if (contract.endsOn !== null && daysBetween(contract.endsOn, state.currentDate) > MAXIMUM_DELAY_DAYS) {
    return closeRun(loseContract(state, contract, "Le chantier a pris trop de retard.", config));
  }
  const { phases } = template;
  const done = contract.completedHours / contract.requiredHours;
  const isLast = run.phase === phases.length - 1;
  // La dernière étape attend la fin des reprises, comme toute livraison.
  if (isLast ? contract.nextInvoiceOn !== null : done >= shareUntil(phases, run.phase + 1) - 1e-6) {
    return isLast ? deliver(state, run, contract, template, config) : finishPhase(state, run, contract, template, config);
  }
  const middle = shareUntil(phases, run.phase) + (phases[run.phase]?.share ?? 0) / 2;
  return run.troubledPhase < run.phase && done >= middle ? raiseTrouble(state, run, contract, config) : state;
}

const closeRun = (state: GameState): GameState => {
  const dice = createDice(state.projects.rngState);
  return updateProjects(state, { run: null, nextOfferOn: addDays(state.currentDate, dice.integer(DAYS_BETWEEN_OFFERS)), rngState: dice.state() });
};

/** Facture une étape et achète ce qu'elle a consommé. */
function invoicePhase(state: GameState, contract: ClientContract, net: Cents, billed: Cents, share: Rate, config: EngineConfig): GameState {
  const service = serviceOf(contract.serviceTemplateId, config);
  if (service === undefined) return state;
  const dueOn = addDays(state.currentDate, config.law.invoicing.defaultPaymentTermDays.value);
  return directCosts(state, service, net, contract.quantities, share, config).reduce(
    (current, cost) => buyOnCredit(current, { ...cost, dueOn }, config.law),
    recordRevenue(invoiceExtraWork(state, contract.id, billed, config), contract, billed),
  );
}

function finishPhase(state: GameState, run: ProjectRun, contract: ClientContract, { phases, title }: ProjectTemplate, config: EngineConfig): GameState {
  const phase = phases[run.phase];
  if (phase === undefined) return state;
  const net = applyRate(contract.netPrice, phase.share);
  const isOnTime = projectDelay(contract, state.currentDate) <= 0;
  const invoiced = invoicePhase(state, contract, net, net, phase.share, config);
  const moved = updateProjects(changeReputation(invoiced, isOnTime ? 2 : 0), { run: { ...run, phase: run.phase + 1, invoiced: run.invoiced + net } });
  return raiseEvent(moved, {
    kind: "project",
    severity: "info",
    title: `Étape terminée : ${phase.label}`,
    body: `${title} : facture envoyée. ${isOnTime ? "Le client est venu voir. Il a hoché la tête, ce qui est beaucoup." : "Le client a regardé le chantier, puis sa montre."} Prochaine étape : ${phases[run.phase + 1]?.label.toLowerCase() ?? ""}.`,
    amount: net,
    relatedEntityId: contract.id,
  });
}

function deliver(state: GameState, run: ProjectRun, contract: ClientContract, { id, title, phases }: ProjectTemplate, config: EngineConfig): GameState {
  const { currentDate } = state;
  const lateDays = contract.endsOn === null ? 0 : daysBetween(contract.endsOn, currentDate);
  const isOnTime = lateDays <= 0;
  const penalty = isOnTime ? 0 : applyRate(contract.netPrice, Math.min(MAXIMUM_PENALTY, Math.ceil(lateDays / 7) * PENALTY_PER_WEEK));
  const bonus = lateDays <= -EARLY_DAYS ? applyRate(contract.netPrice, EARLY_BONUS) : 0;
  const net = contract.netPrice - run.invoiced;
  const billed = Math.max(0, net - contract.depositInvoiced - penalty + bonus);
  const invoiced = invoicePhase(state, contract, net, billed, phases.at(-1)?.share ?? 0, config);
  const closed = replaceContract(countMission(changeReputation(invoiced, isOnTime ? 8 : -4)), {
    // La date promise reste : l'avis du client en dépend.
    ...contract,
    status: "completed",
    nextInvoiceOn: null,
  });
  const delivered = closeRun(
    updateProjects(changeMorale(closed, isOnTime ? 10 : 3, null), {
      delivered: [...closed.projects.delivered, { templateId: id, deliveredOn: currentDate, isOnTime }],
    }),
  );
  const verdict = isOnTime
    ? `Livré à temps. ${bonus > 0 ? "Le client ajoute une prime d'avance." : "Le ruban est coupé, les discours sont longs."}`
    : "Livré en retard : les pénalités sont déduites de la dernière facture.";
  return raiseEvent(delivered, { kind: "project", severity: "info", title: "Chantier livré", body: `${title}. ${verdict}`, amount: billed, relatedEntityId: contract.id });
}

function raiseTrouble(state: GameState, run: ProjectRun, contract: ClientContract, config: EngineConfig): GameState {
  const dice = createDice(state.projects.rngState);
  const fresh = projectEvents.filter(({ id }) => !run.troubleIds.includes(id));
  const trouble = dice.roll() < TROUBLE_PROBABILITY ? dice.pick(fresh) : undefined;
  const next = updateProjects(state, {
    rngState: dice.state(),
    run: { ...run, troubledPhase: run.phase, troubleIds: trouble === undefined ? run.troubleIds : [...run.troubleIds, trouble.id] },
  });
  return trouble === undefined ? next : raiseTemplateEvent(next, trouble.id, contract.id, customerName(state, contract.customerId), config);
}

// ---------------------------------------------------------------------------
// Suivi
// ---------------------------------------------------------------------------

/** Jours de retard sur un avancement régulier ; négatif en avance. */
function projectDelay({ startsOn, endsOn, completedHours, requiredHours }: ClientContract, today: IsoDate): number {
  if (endsOn === null || today <= startsOn) return 0;
  if (today > endsOn) return daysBetween(endsOn, today);
  return Math.round(daysBetween(startsOn, today) - daysBetween(startsOn, endsOn) * Math.min(1, completedHours / requiredHours));
}

export interface ProjectView {
  readonly template: ProjectTemplate;
  readonly contract: ClientContract;
  readonly run: ProjectRun;
  /** Entre 0 et 1. */
  readonly share: Rate;
  readonly delayDays: number;
  readonly daysLeft: number;
  readonly phases: readonly (ProjectPhase & {
    readonly status: "done" | "current" | "ahead";
    /** Avancement de l'étape, entre 0 et 1. */
    readonly progress: Rate;
    readonly plannedOn: IsoDate;
    readonly net: Cents;
  })[];
}

export function projectView(state: GameState): ProjectView | null {
  const { run } = state.projects;
  const template = projectTemplateOf(run?.templateId);
  const contract = state.contracts.find(({ id }) => id === run?.contractId);
  if (run === null || template === undefined || contract === undefined || contract.endsOn === null) return null;
  const { startsOn, endsOn } = contract;
  const share = Math.min(1, contract.completedHours / contract.requiredHours);
  const days = daysBetween(startsOn, endsOn);
  return {
    template,
    contract,
    run,
    share,
    delayDays: projectDelay(contract, state.currentDate),
    daysLeft: daysBetween(state.currentDate, endsOn),
    phases: template.phases.map((phase, index) => {
      const before = shareUntil(template.phases, index);
      return {
        ...phase,
        status: index < run.phase ? "done" : index === run.phase ? "current" : "ahead",
        progress: index < run.phase ? 1 : Math.min(1, Math.max(0, (share - before) / phase.share)),
        plannedOn: addDays(startsOn, Math.round(days * (before + phase.share))),
        net: applyRate(contract.netPrice, phase.share),
      };
    }),
  };
}
