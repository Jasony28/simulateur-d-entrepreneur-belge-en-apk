/** Audit des chantiers : ce que chacun rapporte vraiment, et les indicateurs du mois. */
import type { CleaningMonth, CleaningSite, SiteLog, SiteMonth } from "../../types/cleaning";
import type { Cents, ClientContract, GameState } from "../../types/game";
import { addMonths, daysBetween, isMonthEnd, monthOf, yearMonthOf } from "../calendar";
import { activityIn, customerName, invoiceExtraWork } from "../contracts";
import { applyRate, sumCents, toCents } from "../money";
import { changeMorale } from "../team";
import { changeReputation, raiseEvent, refreshCashPosition, type EngineConfig } from "../state";
import { averageHourlyGross, employerMultiplier, loadedHourlyCost, monthlyPaidHours, payExtraWages, premiumGross } from "./costs";
import {
  addToLog,
  contextOf,
  deepServiceOf,
  emptyLog,
  ongoingSites,
  presentStaff,
  rollCleaning,
  runningSites,
  siteOf,
  updateCleaning,
  updateSite,
  type CleaningContext,
  type RunningSite,
} from "./core";
import { travelPlan } from "./planning";
import { currentQuality, reviewSiteQuality } from "./quality";
import { siteCosts, siteHours, technicalQuote } from "./quote";
import { chargeLogistics, consumeSupplies } from "./supplies";
import { paySocialExtras } from "./workforce";

const MONTHS_KEPT = 24;
/** Un mois sans gouffre ne compte que si l'entreprise a de vrais contrats. */
const SITES_FOR_STREAK = 3;
const MINIMUM_TRACED_INVOICE = 2_500;
const PAPER_DISPUTE_HOURS = 6;
const DISPUTE_MORALE = -3;

// ---------------------------------------------------------------------------
// Relevés du jour
// ---------------------------------------------------------------------------

/** Après une journée de prestations : heures, trajets et produits de chaque chantier, et reprises rattrapées. */
export function recordDay(
  state: GameState,
  worked: ReadonlyMap<string, number>,
  spareHours: number,
  config: EngineConfig,
): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const plan = travelPlan(state, context.deep);
  const next = state.contracts.reduce((current, contract) => {
    const hours = worked.get(contract.id) ?? 0;
    const site = siteOf(state, contract);
    if (hours <= 0 || site === undefined) return current;
    const travel = plan.get(contract.id);
    const logged = addToLog(current, site.quoteId, {
      workedHours: hours,
      travelHours: travel?.dailyHours ?? 0,
      kilometres: travel?.dailyKilometres ?? 0,
    });
    return consumeSupplies(logged, contract, site, hours, config);
  }, state);
  return updateCleaning(next, { pendingReworkHours: Math.max(0, context.cleaning.pendingReworkHours - spareHours) });
}

/** Heures à refaire, prises sur la capacité du jour avant tout nouveau travail. */
export const reworkToday = (state: GameState, capacity: number): number =>
  Math.min(capacity / 2, state.cleaning?.pendingReworkHours ?? 0);

export function recordRevenue(state: GameState, contract: ClientContract, net: Cents): GameState {
  const site = siteOf(state, contract);
  return site === undefined ? state : addToLog(state, site.quoteId, { revenue: net });
}

// ---------------------------------------------------------------------------
// Marge par chantier
// ---------------------------------------------------------------------------

/** Coût réel d'un relevé : heures prestées, refaites et de route, primes, produits, kilomètres et dépannages. */
function logCost(state: GameState, site: CleaningSite, log: SiteLog, contract: ClientContract, config: EngineConfig): Cents {
  const context = contextOf(state, config);
  const travel = context && travelPlan(state, context.deep).get(contract.id);
  const isRecurring = contract.billing === "monthly_recurring";
  const costs = siteCosts(
    state,
    site,
    {
      onSiteHours: log.workedHours,
      travelHours: log.travelHours,
      kilometres: log.kilometres,
      share: isRecurring && contract.requiredHours > 0 ? log.workedHours / contract.requiredHours : 0,
      travel: travel ?? { stops: 1, crew: 1, isBike: false, minutesPerVisit: 0, hours: 0, kilometres: 0, dailyHours: 0, dailyKilometres: 0 },
    },
    config,
  );
  const rework = context === null ? 0 : log.reworkHours * loadedHourlyCost(state, context.deep, config);
  return Math.round(costs.wageCost + costs.travelWageCost + costs.premiumCost + costs.suppliesCost + costs.vehicleCost + rework + log.extraCosts);
}

export type SiteVerdict = "profitable" | "tight" | "sink";

export interface AuditedSite {
  readonly running: RunningSite;
  readonly customer: string;
  readonly verdict: SiteVerdict;
  readonly monthlyMargin: Cents;
  readonly hourlyMargin: Cents;
  readonly monthlyRevenue: Cents;
  readonly workedHours: number;
  readonly travelHours: number;
  readonly travelShare: number;
  readonly leakHours: number;
  readonly reworkHours: number;
  readonly complaints: number;
  readonly quality: number;
  /** Mois mesurés ; 0 = estimation du devis technique. */
  readonly measuredMonths: number;
  /** Première cause à regarder. */
  readonly advice: string;
}

const verdictOf = (hourlyMargin: Cents, profitable: Cents): SiteVerdict =>
  hourlyMargin >= profitable ? "profitable" : hourlyMargin >= 0 ? "tight" : "sink";

/** Chantiers récurrents, du pire au meilleur. */
export function auditSites(state: GameState, config: EngineConfig): readonly AuditedSite[] {
  const context = contextOf(state, config);
  if (context === null) return [];
  return ongoingSites(state, context.deep)
    .filter(({ contract }) => contract.billing === "monthly_recurring")
    .map((running) => auditSite(state, running, context, config))
    .sort((a, b) => a.hourlyMargin - b.hourlyMargin);
}

function auditSite(state: GameState, running: RunningSite, { deep }: CleaningContext, config: EngineConfig): AuditedSite {
  const { contract, site } = running;
  const history = site.history.slice(-3);
  const count = history.length;
  const mean = (pick: (month: SiteMonth) => number): number => history.reduce((total, month) => total + pick(month), 0) / Math.max(1, count);
  const expected = technicalQuote(state, site, contract.netPrice, config);
  const plan = travelPlan(state, deep).get(contract.id);
  const workedHours = count === 0 ? expected.onSiteHours : mean((month) => month.workedHours);
  const travelHours = count === 0 ? (plan?.hours ?? expected.travel.hours) : mean((month) => month.travelHours);
  const monthlyMargin = count === 0 ? expected.margin : Math.round(mean((month) => month.margin));
  const paidHours = workedHours + travelHours;
  const hourlyMargin = paidHours === 0 ? 0 : Math.round(monthlyMargin / paidHours);
  const travelShare = paidHours === 0 ? 0 : travelHours / paidHours;
  const complaints = site.log.complaints + history.reduce((total, month) => total + month.complaints, 0);
  const reworkHours = site.log.reworkHours + mean((month) => month.reworkHours);
  return {
    running,
    customer: customerName(state, contract.customerId),
    verdict: verdictOf(hourlyMargin, toCents(deep.settings.audit.profitableHourlyMargin)),
    monthlyMargin,
    hourlyMargin,
    monthlyRevenue: count === 0 ? contract.netPrice : Math.round(mean((month) => month.revenue)),
    workedHours,
    travelHours,
    travelShare,
    leakHours: mean((month) => month.leakHours),
    reworkHours,
    complaints,
    quality: currentQuality(state, running, config),
    measuredMonths: count,
    advice: adviceFor(running, { travelShare, hourlyMargin, complaints, reworkHours, stops: plan?.stops ?? 1 }),
  };
}

function adviceFor(
  { contract, site }: RunningSite,
  { travelShare, hourlyMargin, complaints, reworkHours, stops }: { travelShare: number; hourlyMargin: Cents; complaints: number; reworkHours: number; stops: number },
): string {
  if (hourlyMargin < 0 && travelShare > 0.18 && stops < 2) return "Trop de route pour un seul arrêt : groupez-le avec un voisin, ou rendez-le.";
  if (hourlyMargin < 0) return contract.priceRatio < 0.95 ? "Vendu sous le prix du marché : renégociez." : "Le prix ne couvre pas le temps passé : renégociez ou rendez-le.";
  if (reworkHours > 1 || complaints > 1) return "Les reprises coûtent plus qu'un rythme soigné.";
  if (travelShare > 0.2) return "La route pèse lourd : cherchez un second client dans cette zone.";
  if (site.pace === "fast") return "Marge serrée par le rythme : une mauvaise visite la mangerait.";
  return "Rien à signaler.";
}

// ---------------------------------------------------------------------------
// Décisions
// ---------------------------------------------------------------------------

export const canRenegotiate = (state: GameState, { site }: RunningSite, { sector }: EngineConfig): boolean =>
  site.renegotiatedOn === null || daysBetween(site.renegotiatedOn, state.currentDate) >= (sector.cleaning?.settings.renegotiation.cooldownDays ?? 0);

/** Chance que le client accepte une hausse : sa satisfaction, et ce qu'il paie déjà. */
export const renegotiationChance = ({ contract }: RunningSite): number =>
  Math.min(0.9, Math.max(0.1, 0.5 + (contract.quality - 70) / 80 - (contract.priceRatio - 1) * 2));

/** Action du joueur : demande une hausse sur un contrat récurrent. */
export function renegotiate(state: GameState, contractId: string, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const running = context && ongoingSites(state, context.deep).find(({ contract }) => contract.id === contractId);
  if (context === null || !running || running.contract.billing !== "monthly_recurring" || !canRenegotiate(state, running, config)) return state;
  if (context.cleaning.publicContracts.some((item) => item.contractId === contractId)) return state;
  const { increase } = context.deep.settings.renegotiation;
  const [isAccepted, rolled] = rollCleaning(state, (dice) => dice.roll() < renegotiationChance(running));
  const marked = updateSite(rolled, running.site.quoteId, (site) => ({ ...site, renegotiatedOn: state.currentDate }));
  const name = customerName(state, running.contract.customerId);
  const change = (contract: ClientContract): ClientContract =>
    isAccepted
      ? { ...contract, netPrice: Math.round(contract.netPrice * (1 + increase)), priceRatio: contract.priceRatio * (1 + increase) }
      : { ...contract, quality: Math.max(0, contract.quality - 5) };
  return raiseEvent(
    { ...marked, contracts: marked.contracts.map((contract) => (contract.id === contractId ? change(contract) : contract)) },
    {
      kind: "sector_specific",
      severity: "info",
      title: isAccepted ? "Hausse acceptée" : "Hausse refusée",
      body: isAccepted ? `${name} paiera ${Math.round(increase * 100)} % de plus dès cette facture.` : `${name} refuse et compare déjà d'autres prix.`,
      relatedEntityId: contractId,
    },
  );
}

/** Action du joueur : rend un chantier, avec un mois de préavis presté et facturé. */
export function leaveSite(state: GameState, contractId: string, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const contract = state.contracts.find(({ id }) => id === contractId);
  if (context === null || contract?.billing !== "monthly_recurring" || contract.status === "terminated") return state;
  if (context.cleaning.endings[contractId] !== undefined) return state;
  const endsOn = addMonths(state.currentDate, 1, 31);
  return changeReputation(updateCleaning(state, { endings: { ...context.cleaning.endings, [contractId]: endsOn } }), -1);
}

// ---------------------------------------------------------------------------
// Clôture du mois
// ---------------------------------------------------------------------------

/** Le dernier jour du mois, après la facturation et la paie : tout ce que le nettoyage ajoute aux comptes. */
export function closeCleaningMonth(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isMonthEnd(state.currentDate)) return state;
  const { deep } = context;
  const logged = state.contracts.flatMap((contract) => {
    const site = siteOf(state, contract);
    const service = site && deepServiceOf(deep, site.serviceId);
    return site === undefined || service === undefined || (site.log.workedHours === 0 && site.log.revenue === 0) ? [] : [{ contract, site, service }];
  });
  const workedHours = logged.reduce((total, { site }) => total + site.log.workedHours, 0);
  const premiums = sumCents(logged.map(({ site, service }) => premiumGross(state, site, service, site.log.workedHours, deep, config)));

  const month = summarise(state, logged, workedHours, config);
  const paid = settleClocking(chargeLogistics(paySocialExtras(state, premiums, config), workedHours, config), logged, config);
  return drawLeaks(refreshSiteHours(archiveLogs(reviewSiteQuality(paid, config), logged, month, config), config), config);
}

function summarise(state: GameState, logged: readonly RunningSite[], workedHours: number, config: EngineConfig): CleaningMonth {
  const { cleaning } = state;
  const isRecurring = ({ contract }: RunningSite): boolean => contract.billing === "monthly_recurring";
  const revenue = (sites: readonly RunningSite[]): Cents => sumCents(sites.map(({ site }) => site.log.revenue));
  const travelHours = logged.reduce((total, { site }) => total + site.log.travelHours, 0);
  const cost = sumCents(logged.map(({ site, contract }) => logCost(state, site, site.log, contract, config)));
  const quality = logged.map((running) => currentQuality(state, running, config));
  const { expected, missed } = cleaning?.attendance ?? { expected: 0, missed: 0 };
  return {
    month: yearMonthOf(state.currentDate),
    paidHours: Math.round(monthlyPaidHours(state, config)),
    workedHours: Math.round(workedHours),
    travelHours: Math.round(travelHours * 10) / 10,
    leakHours: monthlyLeakHours(state),
    absenceRate: expected === 0 ? 0 : missed / expected,
    averageQuality: quality.length === 0 ? 0 : Math.round(quality.reduce((total, value) => total + value, 0) / quality.length),
    recurringRevenue: revenue(logged.filter(isRecurring)),
    oneOffRevenue: revenue(logged.filter((running) => !isRecurring(running))),
    margin: revenue(logged) - cost,
    sinks: auditSites(state, config).filter(({ verdict, measuredMonths }) => verdict === "sink" && measuredMonths > 0).length,
  };
}

const BUSINESS_DAYS_PER_MONTH = 21;

/** Heures payées sans travail à cause du pointage, au rythme de ce mois-ci. */
export const monthlyLeakHours = (state: GameState): number =>
  Math.round(((presentStaff(state).length * (state.cleaning?.leakMinutes ?? 0) * BUSINESS_DAYS_PER_MONTH) / 60) * 10) / 10;

function archiveLogs(state: GameState, logged: readonly RunningSite[], month: CleaningMonth, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const { cleaning, deep } = context;
  const totalHours = logged.reduce((total, { site }) => total + site.log.workedHours, 0);
  const sites = { ...cleaning.sites };
  for (const { contract, site } of logged) {
    const current = sites[site.quoteId];
    if (current === undefined) continue;
    const { log } = current;
    const entry: SiteMonth = {
      month: month.month,
      revenue: log.revenue,
      margin: log.revenue - logCost(state, site, log, contract, config),
      workedHours: log.workedHours,
      travelHours: log.travelHours,
      reworkHours: log.reworkHours,
      leakHours: totalHours === 0 ? 0 : (month.leakHours * log.workedHours) / totalHours,
      complaints: log.complaints,
    };
    sites[site.quoteId] = { ...current, log: emptyLog, history: [...current.history, entry].slice(-deep.settings.audit.historyMonths) };
  }
  // Une fiche sans devis ni contrat ne sert plus : la sauvegarde garde une taille stable.
  const useful = new Set([...state.quotes.map(({ id }) => id), ...state.contracts.map(({ quoteId }) => quoteId)]);
  const kept = Object.fromEntries(Object.entries(sites).filter(([quoteId]) => useful.has(quoteId)));
  const recurring = logged.filter(({ contract }) => contract.billing === "monthly_recurring").length;
  const { counters } = cleaning;
  const sinkFreeMonths = recurring >= SITES_FOR_STREAK && month.sinks === 0 ? counters.sinkFreeMonths + 1 : 0;
  const isReferenceStart = config.law.cleaning.yearEndReferenceStart.value.startsWith(String(monthOf(addMonths(state.currentDate, 1, 1))).padStart(2, "0"));
  const base = cleaning.yearEndBase + monthlyStaffGross(state, config);
  const isPaid = monthOf(state.currentDate) === config.law.cleaning.yearEndPaymentMonth.value;
  return updateCleaning(state, {
    sites: kept,
    months: [...cleaning.months, month].slice(-MONTHS_KEPT),
    counters: { ...counters, sinkFreeMonths },
    attendance: { expected: 0, missed: 0 },
    scheduleBreaches: 0,
    yearEndBase: isReferenceStart ? 0 : base,
    yearEndDue: isReferenceStart ? base : isPaid ? 0 : cleaning.yearEndDue,
  });
}

const monthlyStaffGross = (state: GameState, config: EngineConfig): Cents =>
  Math.round(monthlyPaidHours(state, config) * averageHourlyGross(state, config));

/** Matériel acheté ou vendu : les temps des contrats récurrents suivent au mois suivant. */
function refreshSiteHours(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const hours = new Map(
    runningSites(state, context.deep)
      .filter(({ contract }) => contract.billing === "monthly_recurring")
      .map(({ contract, site }) => [contract.id, siteHours(state, site, context.deep)]),
  );
  return {
    ...state,
    contracts: state.contracts.map((contract) => {
      const requiredHours = hours.get(contract.id);
      return requiredHours === undefined ? contract : { ...contract, requiredHours };
    }),
  };
}

/** Papier : une dispute sur les heures de temps en temps. Logiciel : des extras retrouvés et facturés. */
function settleClocking(state: GameState, logged: readonly RunningSite[], config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || presentStaff(state).length === 0) return state;
  const { clocking } = context.deep.settings;
  if (context.cleaning.clocking === "software") {
    const recurring = logged.filter(({ contract }) => contract.billing === "monthly_recurring" && contract.status === "active");
    const net = applyRate(sumCents(recurring.map(({ site }) => site.log.revenue)), clocking.tracedExtrasShare);
    const largest = [...recurring].sort((a, b) => b.site.log.revenue - a.site.log.revenue)[0];
    if (largest === undefined || net < MINIMUM_TRACED_INVOICE) return state;
    return recordRevenue(invoiceExtraWork(state, largest.contract.id, net, config), largest.contract, net);
  }
  const [isDisputed, rolled] = rollCleaning(state, (dice) => dice.roll() < clocking.paperDisputeProbability);
  if (!isDisputed) return rolled;
  const [plaintiff, drawn] = rollCleaning(rolled, (dice) => dice.pick(presentStaff(state)));
  if (plaintiff === undefined) return drawn;
  const paid = payExtraWages(drawn, plaintiff.grossRate * PAPER_DISPUTE_HOURS, `Heures contestées ${plaintiff.name}`, config);
  return raiseEvent(changeMorale(paid, DISPUTE_MORALE, plaintiff.id), {
    kind: "sector_specific",
    severity: "warning",
    title: "Dispute sur les heures",
    body: `${plaintiff.name} compte ${PAPER_DISPUTE_HOURS} heures de plus que vous. Sans trace fiable, vous payez.`,
    amount: Math.round(plaintiff.grossRate * PAPER_DISPUTE_HOURS * employerMultiplier(config)),
    relatedEntityId: plaintiff.id,
  });
}

/** Minutes perdues par personne et par jour pour le mois qui commence. */
export function drawLeaks(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const { clocking } = context.deep.settings;
  const [minutes, rolled] = rollCleaning(state, (dice) => Math.round(dice.between(clocking.paperMinutesPerDay) * 10) / 10);
  return updateCleaning(rolled, {
    isClockingChecked: false,
    leakMinutes: context.cleaning.clocking === "software" ? clocking.softwareMinutesPerDay : minutes,
  });
}

/** Action du joueur : papier ou logiciel. Le logiciel agit tout de suite. */
export function setClocking(state: GameState, mode: "paper" | "software", config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || context.cleaning.clocking === mode) return state;
  return refreshCashPosition(drawLeaks(updateCleaning(state, { clocking: mode }), config));
}

// ---------------------------------------------------------------------------
// Indicateurs
// ---------------------------------------------------------------------------

interface CleaningKpis {
  /** Marge moyenne par heure prestée ou de route, sur trois mois ; null avant la première clôture. */
  readonly hourlyMargin: Cents | null;
  readonly productiveShare: number | null;
  readonly travelShare: number | null;
  readonly absenceRate: number | null;
  readonly averageQuality: number | null;
  readonly recurringShare: number | null;
  readonly leakHours: number;
  readonly sinks: number;
}

export function cleaningKpis(state: GameState, config: EngineConfig): CleaningKpis {
  const context = contextOf(state, config);
  const months = context?.cleaning.months.slice(-3) ?? [];
  const total = (pick: (month: CleaningMonth) => number): number => months.reduce((sum, month) => sum + pick(month), 0);
  const field = total((month) => month.workedHours + month.travelHours);
  const revenue = total((month) => month.recurringRevenue + month.oneOffRevenue);
  const sites = context === null ? [] : runningSites(state, context.deep);
  return {
    hourlyMargin: field === 0 ? null : Math.round(total((month) => month.margin) / field),
    productiveShare: field === 0 ? null : total((month) => month.workedHours) / field,
    travelShare: field === 0 ? null : total((month) => month.travelHours) / field,
    absenceRate: months.length === 0 ? null : total((month) => month.absenceRate) / months.length,
    averageQuality: sites.length === 0
      ? null
      : Math.round(sites.reduce((sum, running) => sum + currentQuality(state, running, config), 0) / sites.length),
    recurringShare: revenue === 0 ? null : total((month) => month.recurringRevenue) / revenue,
    leakHours: monthlyLeakHours(state),
    sinks: auditSites(state, config).filter(({ verdict }) => verdict === "sink").length,
  };
}

/** Mois entier normal d'un contrat, selon la saison. */
export const seasonalPrice = (contract: ClientContract, month: number, config: EngineConfig): Cents =>
  Math.round(contract.netPrice * activityIn(contract, month, config));
