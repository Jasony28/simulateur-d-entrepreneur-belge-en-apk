/** Marché, devis, prestations et facturation. */
import type {
  Cents,
  ClientContract,
  Customer,
  GameState,
  Invoice,
  IsoDate,
  Quote,
  ServiceTemplate,
} from "../types/game";
import { acquireAsset, missingAssets } from "./assets";
import { fullTimeMonthlyGross, socialContributions } from "./belgianPayroll";
import { determineVatTreatment, vatOn } from "./belgianTax";
import {
  addDays,
  businessDaysIn,
  daysBetween,
  isBusinessDay,
  monthEndOf,
  monthOf,
  nextBusinessDay,
  yearMonthOf,
  yearOf,
} from "./calendar";
import { raiseTemplateEvent } from "./eventTemplates";
import { toCents } from "./money";
import { createDice } from "./random";
import { isAtWork, wageCategoryOf } from "./staffing";
import {
  addAccruals,
  buyOnCredit,
  changeReputation,
  raiseEvent,
  type EngineConfig,
} from "./state";

const BUSINESS_DAYS_PER_MONTH = 21;
const BUSINESS_DAYS_PER_WEEK = 5;
const WEEKS_PER_MONTH = 52 / 12;

// Réglages d'équilibrage de la qualité de service.
const FULL_SERVICE_RATIO = 0.97;
const STARTING_QUALITY = 70;
const MINIMUM_QUALITY = 40;
const LATE_DAYS_BEFORE_CANCELLATION = 30;

export const serviceOf = (templateId: string, { sector }: EngineConfig): ServiceTemplate | undefined =>
  sector.services.find(({ id }) => id === templateId);

const isOpenOpportunity = ({ status }: Quote): boolean => status === "draft" || status === "sent";

export const openOpportunities = (state: GameState): readonly Quote[] => state.quotes.filter(isOpenOpportunity);

const isOngoing = ({ status }: ClientContract): boolean => status === "planned" || status === "active";

export const ongoingContracts = (state: GameState): readonly ClientContract[] => state.contracts.filter(isOngoing);

// ---------------------------------------------------------------------------
// Opportunités
// ---------------------------------------------------------------------------

/** Dote la nouvelle entreprise : matériel de base, découvert autorisé et premières demandes. */
export function openForBusiness(state: GameState, config: EngineConfig): GameState {
  const { market } = config.sector;
  const equipped = market.startingAssetTemplateIds.reduce(
    (current, templateId) => acquireAsset(current, templateId, "owned", config),
    {
      ...state,
      company: { ...state.company, ownerMonthlyDraw: toCents(market.startingOwnerDraw) },
      finances: { ...state.finances, overdraftLimit: toCents(market.startingOverdraftLimit) },
    },
  );
  let next = equipped;
  for (let index = 0; index < market.startingOpportunities; index += 1) next = addOpportunity(next, config, true);
  return next;
}

/** Les jours ouvrables, de nouvelles demandes arrivent selon la saison et la réputation. */
export function generateOpportunities(state: GameState, config: EngineConfig): GameState {
  const { market, seasonality } = config.sector;
  const { currentDate } = state;
  const expired: GameState = {
    ...state,
    quotes: state.quotes.map((quote) =>
      isOpenOpportunity(quote) && quote.validUntil < currentDate ? { ...quote, status: "expired" } : quote,
    ),
  };
  if (!isBusinessDay(currentDate, config.law)) return expired;
  if (openOpportunities(expired).length >= market.maxOpenOpportunities) return expired;

  const dice = createDice(state.rngState);
  const season = seasonality[monthOf(currentDate) - 1] ?? 1;
  const reputationFactor = 0.5 + state.company.reputation / 100;
  const probability = (market.opportunitiesPerMonth * season * reputationFactor) / BUSINESS_DAYS_PER_MONTH;
  const hasNewRequest = dice.roll() < probability;
  const rolled = { ...expired, rngState: dice.state() };
  return hasNewRequest ? addOpportunity(rolled, config, false) : rolled;
}

function addOpportunity(state: GameState, config: EngineConfig, onlyFeasible: boolean): GameState {
  const { sector, law } = config;
  const { market } = sector;
  const dice = createDice(state.rngState);
  const service = dice.pick(
    onlyFeasible
      ? sector.services.filter((candidate) => missingAssets(state, candidate, config).length === 0)
      : sector.services,
  );
  const kind = service && dice.pick(service.customerKinds);
  if (service === undefined || kind === undefined) return state;

  const size = dice.roll();
  const scale = ({ min, max }: { readonly min: number; readonly max: number }): number => min + (max - min) * size;
  const marketPrice = roundPrice(toCents(scale(service.marketPrice)) * state.wageIndexFactor);
  const labourHours = Math.round(scale(service.labourHours));
  const customer: Customer = {
    id: `customer-${state.nextId}`,
    name: dice.pick(market.customerNames[kind]) ?? service.label,
    kind,
    isVatRegistered: kind === "business",
    countryCode: law.meta.country,
    paymentReliability: dice.roll(),
  };
  const isLongTerm = dice.roll() < market.longPaymentTermShare;
  const quote: Quote = {
    id: `quote-${state.nextId + 1}`,
    customerId: customer.id,
    serviceTemplateId: service.id,
    status: "draft",
    createdOn: state.currentDate,
    validUntil: addDays(state.currentDate, market.opportunityValidityDays),
    netPrice: marketPrice,
    marketPrice,
    labourHours,
    estimatedCost: estimatedCost(state, service, labourHours, marketPrice, config),
    decisionOn: null,
    vatTreatment: determineVatTreatment(
      {
        vatRegime: state.company.vatRegime,
        customerKind: kind,
        isCustomerVatRegistered: customer.isVatRegistered,
        customerCountryCode: customer.countryCode,
        isImmovableWork: service.isImmovableWork,
        isRenovationWork: sector.mechanics.some((mechanic) => mechanic.kind === "renovation_vat"),
        dwellingAgeYears: null,
        annualEuConsumerSales: 0,
      },
      law,
    ),
    paymentTermDays:
      kind === "private"
        ? market.privatePaymentTermDays
        : (isLongTerm ? law.invoicing.maxPaymentTermDays : law.invoicing.defaultPaymentTermDays).value,
    depositRate: 0,
    negotiationRound: 0,
    customerCounterOffer: roundPrice(marketPrice * dice.between(market.customerBudget)),
  };
  return {
    ...state,
    rngState: dice.state(),
    nextId: state.nextId + 2,
    customers: [...state.customers, customer],
    quotes: [...state.quotes, quote],
  };
}

/** Arrondi à 5 euros. */
const roundPrice = (amount: number): Cents => Math.round(amount / 500) * 500;

/** Coût de revient si le travail est fait par un salarié de base, sans réduction ONSS. */
function estimatedCost(
  state: GameState,
  service: ServiceTemplate,
  labourHours: number,
  price: Cents,
  { law, sector }: EngineConfig,
): Cents {
  const { jointCommittee, market } = sector;
  const category = jointCommittee.wageCategories[0];
  if (category === undefined) return 0;
  const monthly = fullTimeMonthlyGross(
    { workerStatus: jointCommittee.workerStatus, grossRate: toCents(category.minimumGross) * state.wageIndexFactor },
    jointCommittee,
  );
  const contributions = socialContributions(
    monthly,
    jointCommittee.workerStatus,
    jointCommittee.extraEmployerContributionRate,
    0,
    law,
  );
  const productiveHours = jointCommittee.weeklyHours * WEEKS_PER_MONTH * market.productiveShare;
  const hourlyCost = (monthly + contributions.employer + contributions.annualHolidayContribution) / productiveHours;
  return Math.round(hourlyCost * labourHours + price * service.materialShare);
}

// ---------------------------------------------------------------------------
// Devis
// ---------------------------------------------------------------------------

/** Chance que le client signe à ce prix, entre 0 et 1. */
export function acceptanceProbability(state: GameState, quote: Quote, netPrice: Cents, { sector }: EngineConfig): number {
  const { baseAcceptance, priceSensitivity } = sector.market;
  const reputationEffect = (state.company.reputation - 50) / 200;
  const priceEffect = priceSensitivity * (netPrice / quote.marketPrice - 1);
  return Math.min(0.98, Math.max(0.02, baseAcceptance + reputationEffect - priceEffect));
}

const replaceQuote = (state: GameState, quote: Quote): GameState => ({
  ...state,
  quotes: state.quotes.map((existing) => (existing.id === quote.id ? quote : existing)),
});

/** Demande encore ouverte, sans réponse du joueur et réalisable avec le matériel en place. */
function answerableQuote(state: GameState, quoteId: string, config: EngineConfig): Quote | null {
  const quote = state.quotes.find(({ id }) => id === quoteId);
  const service = quote && serviceOf(quote.serviceTemplateId, config);
  if (quote?.status !== "draft" || service === undefined) return null;
  return missingAssets(state, service, config).length === 0 ? quote : null;
}

/** Action du joueur : envoie un devis à son prix. Le client répond après quelques jours. */
export function sendQuote(state: GameState, quoteId: string, netPrice: Cents, config: EngineConfig): GameState {
  const quote = answerableQuote(state, quoteId, config);
  if (quote === null || netPrice <= 0) return state;
  const dice = createDice(state.rngState);
  const decisionOn = nextBusinessDay(
    addDays(state.currentDate, dice.integer(config.sector.market.decisionDays)),
    config.law,
  );
  const validUntil = decisionOn > quote.validUntil ? decisionOn : quote.validUntil;
  return replaceQuote(
    { ...state, rngState: dice.state() },
    { ...quote, status: "sent", netPrice, decisionOn, validUntil },
  );
}

/** Action du joueur : accepte le budget du client, le contrat est signé aussitôt. */
export function acceptCustomerOffer(state: GameState, quoteId: string, config: EngineConfig): GameState {
  const quote = answerableQuote(state, quoteId, config);
  if (quote === null || quote.customerCounterOffer === null) return state;
  return winContract(state, { ...quote, netPrice: quote.customerCounterOffer }, config);
}

export function declineOpportunity(state: GameState, quoteId: string): GameState {
  const quote = state.quotes.find(({ id }) => id === quoteId);
  return quote?.status === "draft" ? replaceQuote(state, { ...quote, status: "rejected" }) : state;
}

/** Les clients répondent aux devis envoyés. */
export function decideQuotes(state: GameState, config: EngineConfig): GameState {
  return state.quotes
    .filter(({ status, decisionOn }) => status === "sent" && decisionOn !== null && decisionOn <= state.currentDate)
    .reduce((current, quote) => {
      const dice = createDice(current.rngState);
      const isAccepted = dice.roll() < acceptanceProbability(current, quote, quote.netPrice, config);
      const rolled = { ...current, rngState: dice.state() };
      if (isAccepted) return winContract(rolled, quote, config);
      return raiseEvent(replaceQuote(rolled, { ...quote, status: "rejected" }), {
        kind: "quote_rejected",
        severity: "info",
        title: "Devis refusé",
        body: `${customerName(current, quote.customerId)} a choisi un autre prestataire.`,
        relatedEntityId: quote.id,
      });
    }, state);
}

export const customerName = (state: GameState, customerId: string): string =>
  state.customers.find(({ id }) => id === customerId)?.name ?? "Client";

function winContract(state: GameState, quote: Quote, config: EngineConfig): GameState {
  const service = serviceOf(quote.serviceTemplateId, config);
  if (service === undefined) return state;
  const { market, mechanics } = config.sector;
  const dice = createDice(state.rngState);
  const startsOn = nextBusinessDay(addDays(state.currentDate, dice.integer(market.startDelayDays)), config.law);
  const isRecurring = service.billing === "monthly_recurring";
  const contract: ClientContract = {
    id: `contract-${state.nextId}`,
    quoteId: quote.id,
    customerId: quote.customerId,
    serviceTemplateId: service.id,
    status: "planned",
    billing: service.billing,
    startsOn,
    endsOn: service.durationDays === null ? null : addDays(startsOn, service.durationDays),
    netPrice: quote.netPrice,
    vatTreatment: quote.vatTreatment,
    paymentTermDays: quote.paymentTermDays,
    assignedEmployeeIds: [],
    assignedAssetIds: [],
    requiredHours: quote.labourHours,
    completedHours: 0,
    quality: STARTING_QUALITY,
    nextInvoiceOn: isRecurring ? monthEndOf(startsOn) : null,
  };
  const transfer = mechanics.find((mechanic) => mechanic.kind === "staff_transfer");
  const hasTransfer =
    transfer !== undefined &&
    isRecurring &&
    quote.labourHours >= transfer.minimumMonthlyHours &&
    dice.roll() < transfer.probabilityOnContractWin;

  const signed = raiseEvent(
    {
      ...replaceQuote(state, { ...quote, status: "accepted" }),
      rngState: dice.state(),
      nextId: state.nextId + 1,
      contracts: [...state.contracts, contract],
    },
    {
      kind: "quote_signed",
      severity: "info",
      title: "Devis signé",
      body: `${customerName(state, quote.customerId)} : ${service.label}.`,
      amount: quote.netPrice,
      relatedEntityId: contract.id,
      voicemailTriggerId: "client_quote_signed",
    },
  );
  if (!hasTransfer) return signed;
  return raiseTemplateEvent(signed, transfer.eventTemplateId, contract.id, customerName(state, quote.customerId), config);
}

// ---------------------------------------------------------------------------
// Prestations
// ---------------------------------------------------------------------------

const teamBonus = (state: GameState, config: EngineConfig, date: IsoDate): number =>
  Math.max(
    0,
    ...state.employees
      .filter((employee) => isAtWork(employee, date))
      .map((employee) => wageCategoryOf(employee, config)?.teamBonus ?? 0),
  );

/** Heures que l'équipe présente et le dirigeant peuvent prester ce jour ouvrable. */
export function dailyCapacityHours(state: GameState, date: IsoDate, config: EngineConfig): number {
  const { jointCommittee, market } = config.sector;
  const staffHours = state.employees
    .filter((employee) => isAtWork(employee, date))
    .reduce(
      (total, employee) =>
        total +
        (jointCommittee.weeklyHours / BUSINESS_DAYS_PER_WEEK) *
          employee.workShare *
          market.productiveShare *
          (wageCategoryOf(employee, config)?.productivity ?? 1),
      0,
    );
  return market.ownerDailyHours + staffHours * (1 + teamBonus(state, config, date));
}

export interface Workload {
  readonly weeklyCapacityHours: number;
  readonly weeklyCommittedHours: number;
}

/** Charge hebdomadaire des contrats en cours face aux heures disponibles aujourd'hui. */
export function workload(state: GameState, config: EngineConfig): Workload {
  const committed = ongoingContracts(state).reduce((total, contract) => {
    if (contract.billing === "monthly_recurring") return total + contract.requiredHours / WEEKS_PER_MONTH;
    const weeksLeft = Math.max(1, daysBetween(state.currentDate, contract.endsOn ?? state.currentDate) / 7);
    return total + (contract.requiredHours - contract.completedHours) / weeksLeft;
  }, 0);
  return {
    weeklyCapacityHours: dailyCapacityHours(state, state.currentDate, config) * BUSINESS_DAYS_PER_WEEK,
    weeklyCommittedHours: committed,
  };
}

/** Heures à prester ce mois-ci : au prorata si le contrat récurrent commence en cours de mois. */
function monthlyTargetHours(contract: ClientContract, date: IsoDate, { law }: EngineConfig): number {
  const monthStart = `${yearMonthOf(date)}-01`;
  if (contract.startsOn <= monthStart) return contract.requiredHours;
  const monthEnd = monthEndOf(date);
  return (
    (contract.requiredHours * businessDaysIn(contract.startsOn, monthEnd, law)) /
    businessDaysIn(monthStart, monthEnd, law)
  );
}

/** Heures à faire aujourd'hui : un retard est réparti sur les jours ouvrables restants. */
function hoursNeededToday(contract: ClientContract, date: IsoDate, config: EngineConfig): number {
  if (contract.billing !== "monthly_recurring") return contract.requiredHours - contract.completedHours;
  const remaining = monthlyTargetHours(contract, date, config) - contract.completedHours;
  return Math.max(0, remaining / businessDaysIn(date, monthEndOf(date), config.law));
}

/** Les jours ouvrables, répartit les heures : contrats récurrents d'abord, puis missions par échéance. */
export function performContractWork(state: GameState, config: EngineConfig): GameState {
  const { currentDate } = state;
  if (!isBusinessDay(currentDate, config.law)) return state;

  let capacity = dailyCapacityHours(state, currentDate, config);
  const worked = new Map<string, ClientContract>();
  const running = state.contracts
    .filter((contract) => isOngoing(contract) && contract.startsOn <= currentDate)
    .sort((a, b) => (a.endsOn ?? "").localeCompare(b.endsOn ?? ""));
  for (const contract of running) {
    const hours = Math.min(capacity, hoursNeededToday(contract, currentDate, config));
    capacity -= hours;
    const completedHours = contract.completedHours + hours;
    const isFinished =
      contract.billing !== "monthly_recurring" && completedHours >= contract.requiredHours - 0.001;
    worked.set(contract.id, {
      ...contract,
      status: "active",
      completedHours,
      nextInvoiceOn: isFinished ? currentDate : contract.nextInvoiceOn,
    });
  }
  return { ...state, contracts: state.contracts.map((contract) => worked.get(contract.id) ?? contract) };
}

// ---------------------------------------------------------------------------
// Facturation
// ---------------------------------------------------------------------------

/** Facture les missions terminées et, en fin de mois, les heures prestées des contrats récurrents. */
export function issueInvoices(state: GameState, config: EngineConfig): GameState {
  const { currentDate } = state;
  return state.contracts.filter(isOngoing).reduce((current, contract) => {
    if (contract.nextInvoiceOn !== null && contract.nextInvoiceOn <= currentDate) {
      const invoiced = invoiceContract(current, contract, config);
      return contract.billing === "monthly_recurring"
        ? reviewMonth(invoiced, contract, config)
        : closeMission(invoiced, contract);
    }
    const isAbandoned =
      contract.endsOn !== null && daysBetween(contract.endsOn, currentDate) > LATE_DAYS_BEFORE_CANCELLATION;
    return isAbandoned ? loseContract(current, contract, "La mission a pris trop de retard.") : current;
  }, state);
}

function invoiceContract(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const { law, sector } = config;
  const { currentDate } = state;
  const service = serviceOf(contract.serviceTemplateId, config);
  const customer = state.customers.find(({ id }) => id === contract.customerId);
  // Les heures non prestées ne sont pas facturées.
  const share = Math.min(1, contract.completedHours / contract.requiredHours);
  const netAmount = Math.round(contract.netPrice * share);
  if (service === undefined || customer === undefined || netAmount === 0) return state;

  const dice = createDice(state.rngState);
  const dueOn = addDays(currentDate, contract.paymentTermDays);
  const unreliability = 1 - customer.paymentReliability;
  const isDefaulting = dice.roll() < unreliability * sector.market.worstDefaultRate;
  const isLate = dice.roll() < unreliability;
  const delay = isLate ? dice.integer({ min: 1, max: sector.market.maxPaymentDelayDays }) : 0;
  const vatAmount = vatOn(netAmount, contract.vatTreatment, law);
  const year = yearOf(currentDate);
  const sequence = state.invoices.filter(({ issuedOn }) => yearOf(issuedOn) === year).length + 1;
  const invoice: Invoice = {
    id: `invoice-${state.nextId}`,
    number: `${year}-${String(sequence).padStart(3, "0")}`,
    customerId: customer.id,
    contractId: contract.id,
    status: "open",
    issuedOn: currentDate,
    dueOn,
    netAmount,
    vatTreatment: contract.vatTreatment,
    vatAmount,
    expectedPaymentOn: isDefaulting ? null : addDays(dueOn, delay),
    paidOn: null,
    remindersSent: 0,
    sentViaPeppol: customer.isVatRegistered,
  };
  const issued = addAccruals(
    { ...state, rngState: dice.state(), nextId: state.nextId + 1, invoices: [...state.invoices, invoice] },
    { outputVat: vatAmount },
  );
  return buyOnCredit(
    issued,
    {
      label: `Produits et fournitures ${invoice.number}`,
      net: Math.round(netAmount * service.materialShare),
      hasVat: true,
      dueOn: addDays(currentDate, law.invoicing.defaultPaymentTermDays.value),
    },
    law,
  );
}

const replaceContract = (state: GameState, contract: ClientContract): GameState => ({
  ...state,
  contracts: state.contracts.map((existing) => (existing.id === contract.id ? contract : existing)),
});

function reviewMonth(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const target = monthlyTargetHours(contract, state.currentDate, config);
  const ratio = target === 0 ? 1 : contract.completedHours / target;
  const isWellServed = ratio >= FULL_SERVICE_RATIO;
  const quality = Math.min(100, contract.quality + (isWellServed ? 3 : -Math.round((1 - ratio) * 60)));
  const reviewed = changeReputation(state, isWellServed ? 1 : -Math.round((1 - ratio) * 8));
  const next: ClientContract = {
    ...contract,
    quality,
    completedHours: 0,
    nextInvoiceOn: monthEndOf(addDays(state.currentDate, 1)),
  };
  return quality < MINIMUM_QUALITY
    ? loseContract(reviewed, next, "Trop d'heures n'ont pas été prestées.")
    : replaceContract(reviewed, next);
}

function closeMission(state: GameState, contract: ClientContract): GameState {
  const isLate = contract.endsOn !== null && contract.endsOn < state.currentDate;
  return replaceContract(changeReputation(state, isLate ? -5 : 2), {
    ...contract,
    status: "completed",
    nextInvoiceOn: null,
  });
}

function loseContract(state: GameState, contract: ClientContract, reason: string): GameState {
  const ended = replaceContract(changeReputation(state, -8), {
    ...contract,
    status: "terminated",
    endsOn: state.currentDate,
    nextInvoiceOn: null,
  });
  return raiseEvent(ended, {
    kind: "contract_lost",
    severity: "critical",
    title: "Contrat perdu",
    body: `${customerName(state, contract.customerId)} met fin au contrat. ${reason}`,
    amount: contract.netPrice,
    relatedEntityId: contract.id,
  });
}
