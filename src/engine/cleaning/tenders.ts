/** Appels d'offres publics : critères, offre, classement, cautionnement et fin de marché. */
import type { CertificationId, PublicTender, TenderBid, TenderBuyer, TenderScore } from "../../types/cleaning";
import type { Cents, ClientContract, Customer, GameState, Quote } from "../../types/game";
import { missingAssets } from "../assets";
import { addDays, addMonths, daysBetween, isBusinessDay, isMonthEnd, monthsBetween, nextBusinessDay } from "../calendar";
import { roundPrice, serviceOf, winContract } from "../contracts";
import { applyRate, sumCents, toCents } from "../money";
import { canPay, isReceivable, postToBank, raiseEvent, refreshCashPosition, type EngineConfig } from "../state";
import { contextOf, nextCleaningId, ownsAsset, rollCleaning, siteOf, updateCleaning, zoneDistance, type CleaningContext } from "./core";
import { averageSiteQuality } from "./quality";
import { drawSite, siteHours, suppliesPrice, technicalQuote } from "./quote";
import { heldCertifications } from "./workforce";
import { workload } from "../contracts";

const TENDER_SERVICE = "public_buildings";
const BUSINESS_DAYS_PER_MONTH = 21;
const RESULT_SHOWN_DAYS = 45;
const RENEWAL_NOTICE_DAYS = 50;
/** Au-delà de cette hausse sur l'estimation, l'offre est jugée irrégulière. */
const MAXIMUM_PRICE_FACTOR = 1.25;
/** En dessous, le pouvoir adjudicateur exige une justification et l'écarte. */
const MINIMUM_PRICE_FACTOR = 0.7;

export const buyerOf = ({ deep }: CleaningContext, buyerId: string): TenderBuyer | undefined =>
  deep.tenderBuyers.find(({ id }) => id === buyerId);

/** Cautionnement exigé pour ce prix ; zéro sous le seuil légal. */
export function depositFor(monthlyPrice: Cents, durationMonths: number, { law }: EngineConfig): Cents {
  const value = monthlyPrice * durationMonths;
  const { depositRate, depositThreshold } = law.publicProcurement;
  return value < toCents(depositThreshold.value) ? 0 : applyRate(value, depositRate.value);
}

export const depositsHeld = ({ cleaning }: GameState): Cents =>
  sumCents((cleaning?.publicContracts ?? []).map(({ deposit }) => deposit));

// ---------------------------------------------------------------------------
// Critères
// ---------------------------------------------------------------------------

interface TenderRequirement {
  readonly label: string;
  readonly isMet: boolean;
}

/** Conditions d'accès, telles que le cahier des charges les publie. */
export function tenderRequirements(state: GameState, tender: PublicTender, config: EngineConfig): readonly TenderRequirement[] {
  const context = contextOf(state, config);
  const buyer = context && buyerOf(context, tender.buyerId);
  if (context === null || !buyer) return [];
  const service = serviceOf(tender.site.serviceId, config);
  const held = heldCertifications(state);
  const isInDebt = state.liabilities.some(
    ({ kind, status, noticeSentOn, planId }) =>
      (kind === "social_security" || kind === "vat" || kind === "withholding_tax" || kind === "corporate_tax" || kind === "personal_income_tax") &&
      planId === null &&
      (status === "overdue" || (noticeSentOn !== null && status !== "paid")),
  );
  const labelOf = (id: CertificationId): string => context.deep.certifications.find((item) => item.id === id)?.label ?? id;
  const missing = service === undefined ? [] : missingAssets(state, service, config);
  return [
    { label: `Réputation d'au moins ${buyer.minimumReputation}`, isMet: state.company.reputation >= buyer.minimumReputation },
    {
      label: `${buyer.minimumMonths} mois d'activité`,
      isMet: monthsBetween(state.company.foundedOn, state.currentDate) >= buyer.minimumMonths,
    },
    { label: "Attestations ONSS et fiscale en ordre", isMet: !isInDebt },
    ...(buyer.needsEcoRange ? [{ label: "Gamme écolabel", isMet: context.cleaning.range === "eco" }] : []),
    ...buyer.certificationIds.map((id) => ({ label: labelOf(id), isMet: held.has(id) })),
    ...(missing.length > 0 ? missing.map(({ label }) => ({ label, isMet: false })) : [{ label: "Matériel exigé", isMet: true }]),
  ];
}

export const isEligible = (state: GameState, tender: PublicTender, config: EngineConfig): boolean =>
  tenderRequirements(state, tender, config).every(({ isMet }) => isMet);

/** Notes de votre dossier, entre 0 et 1, visibles avant d'envoyer. */
export function ownScores(state: GameState, tender: PublicTender, config: EngineConfig): Pick<TenderBid, "quality" | "reactivity"> {
  const context = contextOf(state, config);
  if (context === null) return { quality: 0, reactivity: 0 };
  const { cleaning, deep } = context;
  const average = averageSiteQuality(state, config) ?? deep.settings.quality.base;
  const quality =
    ((average - 40) / 60) * 0.55 +
    Math.min(0.2, heldCertifications(state).size * 0.05) +
    (cleaning.range === "eco" ? 0.15 : 0) +
    (cleaning.mobility === "bike" ? 0.05 : 0) +
    (cleaning.clocking === "software" ? 0.05 : 0);
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(state, config);
  const load = weeklyCapacityHours > 0 ? weeklyCommittedHours / weeklyCapacityHours : 2;
  const { minutes } = zoneDistance(deep, cleaning.facility.zone, tender.site.zone);
  const reactivity = (load < 0.85 ? 0.4 : load < 1.05 ? 0.25 : 0.1) + Math.max(0, 0.35 - minutes / 70) + Math.min(0.25, (cleaning.students.length > 0 ? 0.1 : 0) + (ownsAsset(state, "van") ? 0.15 : 0));
  const clamp = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
  return { quality: clamp(quality), reactivity: clamp(reactivity) };
}

/** Classement transparent : le prix le plus bas reçoit tous les points de prix, les autres en proportion. */
export function rankBids(bids: readonly TenderBid[], { weights }: Pick<TenderBuyer, "weights">): readonly TenderScore[] {
  const lowest = Math.min(...bids.map(({ monthlyPrice }) => monthlyPrice));
  const round = (value: number): number => Math.round(value * 10) / 10;
  return bids
    .map((bid) => {
      const pricePoints = round((weights.price * lowest) / bid.monthlyPrice);
      const qualityPoints = round(weights.quality * bid.quality);
      const reactivityPoints = round(weights.reactivity * bid.reactivity);
      return { ...bid, pricePoints, qualityPoints, reactivityPoints, total: round(pricePoints + qualityPoints + reactivityPoints) };
    })
    .sort((a, b) => b.total - a.total || a.monthlyPrice - b.monthlyPrice);
}

export const priceBounds = ({ estimate }: PublicTender): { readonly min: Cents; readonly max: Cents } => ({
  min: roundPrice(estimate * MINIMUM_PRICE_FACTOR),
  max: roundPrice(estimate * MAXIMUM_PRICE_FACTOR),
});

/** Action du joueur : remet une offre, modifiable jusqu'à la clôture. */
export function submitBid(state: GameState, tenderId: string, monthlyPrice: Cents, config: EngineConfig): GameState {
  const tender = state.cleaning?.tenders.find(({ id }) => id === tenderId);
  if (tender === undefined || tender.ranking !== null || !isEligible(state, tender, config)) return state;
  const { min, max } = priceBounds(tender);
  if (monthlyPrice < min || monthlyPrice > max) return state;
  const bid: TenderBid = { name: state.company.name, isOwn: true, monthlyPrice, ...ownScores(state, tender, config) };
  return replaceTender(state, { ...tender, bid });
}

const replaceTender = (state: GameState, tender: PublicTender): GameState =>
  updateCleaning(state, { tenders: (state.cleaning?.tenders ?? []).map((item) => (item.id === tender.id ? tender : item)) });

export const openTenders = ({ cleaning }: GameState): readonly PublicTender[] =>
  (cleaning?.tenders ?? []).filter(({ ranking }) => ranking === null);

// ---------------------------------------------------------------------------
// Vie des marchés
// ---------------------------------------------------------------------------

/** Publie un marché. `renewed` reprend les locaux d'un marché qui se termine. */
export function publishTender(state: GameState, config: EngineConfig, renewed?: Pick<PublicTender, "buyerId" | "customerName" | "site">): GameState {
  const context = contextOf(state, config);
  const service = context?.deep.services.find(({ serviceId }) => serviceId === TENDER_SERVICE);
  const template = serviceOf(TENDER_SERVICE, config);
  if (context === null || service === undefined || template === undefined) return state;
  const { deep } = context;
  const { tenders } = deep.settings;
  const [id, numbered] = nextCleaningId(state, "tender");
  const [tender, rolled] = rollCleaning(numbered, (dice): PublicTender | null => {
    const drawn = dice.pick(deep.tenderBuyers);
    const buyer = renewed === undefined ? drawn : buyerOf(context, renewed.buyerId);
    if (buyer === undefined) return null;
    const hourly = toCents(template.marketPrice.max) / template.labourHours.max;
    const hours = Math.round(dice.between(buyer.monthlyHours));
    const site = renewed?.site ?? drawSite(dice, { quoteId: id, service, standardHours: hours, labourPrice: 0 }, deep);
    const labourPrice = Math.round(site.standardHours * hourly * state.wageIndexFactor * (1 + deep.settings.marketUplift));
    const estimate = roundPrice(labourPrice + suppliesPrice(state, { ...site, labourPrice }, deep));
    const count = dice.integer(tenders.rivals);
    const names = [...tenders.rivalNames];
    const rivals = Array.from({ length: count }, (_, index): TenderBid => {
      // Le rival de la ville est toujours de la partie.
      const name = index === 0 && state.life.rival.name !== "" ? state.life.rival.name : (dice.pick(names) ?? "Concurrent");
      names.splice(names.indexOf(name), names.includes(name) ? 1 : 0);
      return {
        name,
        isOwn: false,
        monthlyPrice: roundPrice(estimate * dice.between(tenders.rivalPrice)),
        quality: Math.round(dice.between(tenders.rivalQuality) * 100) / 100,
        reactivity: Math.round(dice.between(tenders.rivalQuality) * 100) / 100,
      };
    });
    const { paymentTermDays, longPaymentTermDays } = config.law.publicProcurement;
    return {
      id,
      buyerId: buyer.id,
      customerName: renewed?.customerName ?? dice.pick(buyer.customerNames) ?? buyer.label,
      closesOn: nextBusinessDay(addDays(state.currentDate, dice.integer(tenders.openDays)), config.law),
      durationMonths: dice.pick(tenders.durationMonths) ?? 12,
      estimate,
      paymentTermDays: (dice.roll() < tenders.longTermShare ? longPaymentTermDays : paymentTermDays).value,
      site: { ...site, quoteId: id, labourPrice },
      rivals,
      bid: null,
      ranking: null,
    };
  });
  return tender === null ? rolled : updateCleaning(rolled, { tenders: [...(rolled.cleaning?.tenders ?? []), tender] });
}

/** Un jour ouvrable : publications, clôtures et attributions. */
export function runTenders(state: GameState, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null || !isBusinessDay(state.currentDate, config.law)) return state;
  const { tenders: settings } = context.deep.settings;
  const { currentDate } = state;
  const due = openTenders(state).filter(({ closesOn }) => closesOn <= currentDate);
  const awarded = due.reduce((current, tender) => awardTender(current, tender, config), state);
  const kept = updateCleaning(awarded, {
    tenders: (awarded.cleaning?.tenders ?? []).filter(
      ({ ranking, closesOn }) => ranking === null || daysBetween(closesOn, currentDate) < RESULT_SHOWN_DAYS,
    ),
  });
  const [isPublished, rolled] = rollCleaning(kept, (dice) => dice.roll() < settings.monthlyProbability / BUSINESS_DAYS_PER_MONTH);
  const isEarly = daysBetween(state.company.foundedOn, currentDate) < settings.quietDays;
  if (!isPublished || isEarly || openTenders(rolled).length >= settings.maximumOpen) return rolled;
  return publishTender(rolled, config);
}

function awardTender(state: GameState, tender: PublicTender, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const buyer = context && buyerOf(context, tender.buyerId);
  if (context === null || !buyer) return state;
  // Une attestation perdue entre le dépôt et l'attribution écarte l'offre.
  const own = tender.bid !== null && isEligible(state, tender, config) ? [tender.bid] : [];
  const ranking = rankBids([...own, ...tender.rivals], buyer);
  const closed = replaceTender(state, { ...tender, ranking });
  if (tender.bid === null) return closed;
  const [winner] = ranking;
  const announce = (current: GameState, severity: "info" | "warning", title: string, body: string): GameState =>
    raiseEvent(current, { kind: "sector_specific", severity, title, body, relatedEntityId: null });
  if (own.length === 0) {
    return announce(closed, "warning", "Offre écartée", `${tender.customerName} : une condition du cahier des charges n'est plus remplie.`);
  }
  if (winner?.isOwn !== true) {
    const rank = ranking.findIndex(({ isOwn }) => isOwn) + 1;
    return announce(closed, "info", "Marché public perdu", `${tender.customerName} choisit ${winner?.name ?? "un concurrent"}. Vous êtes ${rank}e. Le détail des points est dans les appels d'offres.`);
  }
  const deposit = depositFor(winner.monthlyPrice, tender.durationMonths, config);
  if (!canPay(state, deposit)) {
    return announce(closed, "warning", "Marché gagné, puis perdu", `${tender.customerName} exige un cautionnement que votre compte ne peut pas bloquer.`);
  }
  return signPublicContract(closed, tender, winner.monthlyPrice, deposit, config);
}

function signPublicContract(state: GameState, tender: PublicTender, monthlyPrice: Cents, deposit: Cents, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  if (context === null) return state;
  const customer: Customer = {
    id: `customer-${state.nextId}`,
    name: tender.customerName,
    kind: "public",
    isVatRegistered: false,
    countryCode: config.law.meta.country,
    paymentReliability: context.deep.settings.tenders.paymentReliability,
  };
  const quoteId = `quote-${state.nextId + 1}`;
  const site = { ...tender.site, quoteId };
  const quote: Quote = {
    id: quoteId,
    customerId: customer.id,
    serviceTemplateId: site.serviceId,
    status: "sent",
    createdOn: state.currentDate,
    validUntil: state.currentDate,
    netPrice: monthlyPrice,
    marketPrice: tender.estimate,
    labourHours: siteHours(state, site, context.deep),
    estimatedCost: technicalQuote(state, site, monthlyPrice, config).totalCost,
    quantities: { kilometres: 0, wasteTonnes: 0 },
    dwellingAgeYears: null,
    decisionOn: state.currentDate,
    acceptance: 1,
    vatTreatment: state.company.vatRegime === "franchise" ? "franchise" : "standard_21",
    paymentTermDays: tender.paymentTermDays,
    requestedTermDays: tender.paymentTermDays,
    hasIndexation: true,
    counterTermDays: null,
    depositRate: 0,
    negotiationRound: 0,
    customerCounterOffer: null,
  };
  const prepared: GameState = {
    ...state,
    nextId: state.nextId + 2,
    customers: [...state.customers, customer],
    quotes: [...state.quotes, quote],
    cleaning: { ...context.cleaning, sites: { ...context.cleaning.sites, [quoteId]: site } },
  };
  const contractId = `contract-${prepared.nextId}`;
  const signed = winContract(prepared, quote, config);
  const { cleaning } = signed;
  if (cleaning === null) return signed;
  const endsOn = addMonths(state.currentDate, tender.durationMonths, 31);
  const registered = updateCleaning(signed, {
    publicContracts: [...cleaning.publicContracts, { contractId, endsOn, deposit }],
    endings: { ...cleaning.endings, [contractId]: endsOn },
    counters: { ...cleaning.counters, publicWon: cleaning.counters.publicWon + 1 },
  });
  return deposit === 0 ? registered : refreshCashPosition(postToBank(registered, "deposit", -deposit, `Cautionnement ${tender.customerName}`));
}

/** Rend le cautionnement d'un marché terminé ou perdu. */
export function releaseDeposit(state: GameState, contractId: string): GameState {
  const contract = state.cleaning?.publicContracts.find((item) => item.contractId === contractId);
  if (state.cleaning === null || contract === undefined) return state;
  const removed = updateCleaning(state, { publicContracts: state.cleaning.publicContracts.filter((item) => item !== contract) });
  return contract.deposit === 0 ? removed : postToBank(removed, "deposit", contract.deposit, "Cautionnement rendu");
}

/** Le dernier jour du mois, après la facture : contrats arrivés à terme, et marchés remis en concurrence. */
export function endContracts(state: GameState, config: EngineConfig): GameState {
  const { cleaning, currentDate } = state;
  if (cleaning === null || !isMonthEnd(currentDate)) return state;
  const renewed = cleaning.publicContracts.reduce((current, { contractId, endsOn }) => {
    const left = daysBetween(currentDate, endsOn);
    const contract = state.contracts.find(({ id }) => id === contractId);
    const site = contract && siteOf(state, contract);
    if (left <= 0 || left > RENEWAL_NOTICE_DAYS || contract === undefined || site === undefined) return current;
    const customerName = state.customers.find(({ id }) => id === contract.customerId)?.name ?? "";
    const isPublished = openTenders(current).some((tender) => tender.customerName === customerName);
    const buyerId = config.sector.cleaning?.tenderBuyers.find(({ customerNames }) => customerNames.includes(customerName))?.id;
    if (isPublished || buyerId === undefined) return current;
    return publishTender(current, config, { buyerId, customerName, site: { ...site, history: [], qualityMemory: 0 } });
  }, state);
  return Object.entries(cleaning.endings)
    .filter(([, endsOn]) => endsOn <= currentDate)
    .reduce((current, [contractId]) => endContract(current, contractId), renewed);
}

function endContract(state: GameState, contractId: string): GameState {
  if (state.cleaning === null) return state;
  const { [contractId]: _ended, ...endings } = state.cleaning.endings;
  const contract = state.contracts.find(({ id }) => id === contractId);
  const closed = releaseDeposit(updateCleaning(state, { endings }), contractId);
  if (contract === undefined || (contract.status !== "active" && contract.status !== "planned")) return closed;
  const name = state.customers.find(({ id }) => id === contract.customerId)?.name ?? "Client";
  const ended: ClientContract = { ...contract, status: "terminated", endsOn: state.currentDate, nextInvoiceOn: null };
  return raiseEvent(
    { ...closed, contracts: closed.contracts.map((item) => (item.id === contractId ? ended : item)) },
    { kind: "sector_specific", severity: "info", title: "Chantier rendu", body: `${name} : le contrat est arrivé à son terme.`, relatedEntityId: contractId },
  );
}

/** Factures publiques encore ouvertes : l'argent viendra, mais tard. */
export const publicReceivables = (state: GameState): Cents => {
  const publicIds = new Set(state.customers.filter(({ kind }) => kind === "public").map(({ id }) => id));
  return sumCents(state.invoices.filter((invoice) => isReceivable(invoice) && publicIds.has(invoice.customerId)).map(({ netAmount, vatAmount }) => netAmount + vatAmount));
};
