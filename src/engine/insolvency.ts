/** Crise : réorganisation judiciaire, plan soumis aux créanciers et faillite. */
import type {
  BankruptcyOutcome,
  Cents,
  GameState,
  JudicialReorganisation,
  LawConfig,
  Liability,
  LiabilityKind,
  Rate,
  SectorConfig,
} from "../types/game";
import { resumeLoans } from "./banking";
import { addDays, addMonths, daysBetween, monthsBetween } from "./calendar";
import { REORGANISATION_PLAN_ID, splitEvenly } from "./debts";
import { balanceSheet } from "./mechanics";
import { applyRate, sumCents, toCents } from "./money";
import { createDice } from "./random";
import {
  buyOnCredit,
  canPay,
  changeReputation,
  grossAmount,
  isReceivable,
  postToBank,
  raiseEvent,
  refreshCashPosition,
  type EngineConfig,
} from "./state";

const VOTE_DELAY_DAYS = 14;
/** Règle du jeu : au deuxième rejet, le tribunal met fin à la procédure. */
const MAX_REJECTED_PLANS = 2;
/** Un compte qui oscille autour de zéro ne déclenche pas une alerte par semaine. */
const OVERDRAFT_ALERT_INTERVAL_DAYS = 60;
const INVOICE_DUE_DAYS = 30;
const QUARTERS_PER_YEAR = 4;
const MONTHS_PER_YEAR = 12;
/** Équilibrage : ce que les biens et créances rapportent dans une vente forcée. */
const FORCED_SALE_SHARE = 0.4;
const RECEIVABLES_RECOVERY_SHARE = 0.6;
/** Sous cette part du capital conseillé, le jeu juge les fonds de départ manifestement insuffisants. */
const SUFFICIENT_EQUITY_SHARE = 0.8;

const isUnpaid = ({ status }: Liability): boolean => status !== "paid";

const withReorganisation = (state: GameState, changes: Partial<JudicialReorganisation>): GameState => {
  const { judicialReorganisation } = state.company;
  if (judicialReorganisation === null) return state;
  return {
    ...state,
    company: { ...state.company, judicialReorganisation: { ...judicialReorganisation, ...changes } },
  };
};

// ---------------------------------------------------------------------------
// Ouverture et sursis
// ---------------------------------------------------------------------------

/** Une PRJ suppose des paiements en danger. Le jeu n'en permet qu'une par entreprise. */
export const canOpenReorganisation = ({ company, liabilities, loans, finances }: GameState): boolean =>
  company.status === "active" &&
  company.judicialReorganisation === null &&
  (liabilities.some(({ status }) => status === "overdue") ||
    loans.some(({ arrearsSince }) => arrearsSince !== null) ||
    finances.availableCash < 0);

export const frozenDebt = (state: GameState): Cents =>
  sumCents(
    state.liabilities.filter((liability) => liability.isFrozen && isUnpaid(liability)).map(({ amount }) => amount),
  );

/** Gèle les dettes antérieures, sauf les salaires. Les nouvelles dettes doivent être payées à temps. */
export function openReorganisation(state: GameState, { law }: EngineConfig): GameState {
  if (!canOpenReorganisation(state)) return state;
  const { currentDate } = state;
  const protectedState: GameState = {
    ...changeReputation(state, -10),
    liabilities: state.liabilities.map((liability) =>
      isUnpaid(liability) && liability.kind !== "wages" && liability.amount > 0
        ? { ...liability, isFrozen: true, status: "open", planId: null }
        : liability,
    ),
  };
  const opened: GameState = {
    ...protectedState,
    company: {
      ...protectedState.company,
      status: "judicial_reorganisation",
      judicialReorganisation: {
        openedOn: currentDate,
        protectionEndsOn: addMonths(currentDate, law.insolvency.reorganisationInitialMonths.value, 31),
        proposedRepaymentShare: null,
        proposedYears: null,
        rejectedPlans: 0,
        voteOn: null,
        planApprovedOn: null,
      },
    },
    finances: { ...protectedState.finances, daysInPaymentDefault: 0, creditApplication: null },
  };
  const charged = buyOnCredit(
    opened,
    {
      label: "Avocat et frais de PRJ",
      net: toCents(law.insolvency.reorganisationCost.value),
      hasVat: true,
      dueOn: addDays(currentDate, INVOICE_DUE_DAYS),
    },
    law,
  );
  return refreshCashPosition(
    raiseEvent(charged, {
      kind: "reorganisation",
      severity: "critical",
      title: "PRJ ouverte",
      body: "Vos anciennes dettes sont gelées. Déposez un plan de remboursement dans Banque avant la fin du sursis, et payez les nouvelles dettes à temps.",
      amount: frozenDebt(charged),
      relatedEntityId: null,
    }),
  );
}

/** Dernier jour possible du sursis, prolongations comprises. */
const latestProtectionEnd = ({ openedOn }: JudicialReorganisation, law: LawConfig): string =>
  addMonths(openedOn, law.insolvency.reorganisationMaxMonths.value, 31);

/** Le tribunal ne prolonge que si les nouvelles dettes sont payées. */
export function canExtendProtection({ company, liabilities }: GameState, law: LawConfig): boolean {
  const { judicialReorganisation, status } = company;
  return (
    status === "judicial_reorganisation" &&
    judicialReorganisation !== null &&
    judicialReorganisation.protectionEndsOn < latestProtectionEnd(judicialReorganisation, law) &&
    !liabilities.some((liability) => liability.status === "overdue")
  );
}

export function extendProtection(state: GameState, { law }: EngineConfig): GameState {
  const { judicialReorganisation } = state.company;
  if (judicialReorganisation === null || !canExtendProtection(state, law)) return state;
  const extended = addMonths(
    judicialReorganisation.protectionEndsOn,
    law.insolvency.reorganisationInitialMonths.value,
    31,
  );
  const latest = latestProtectionEnd(judicialReorganisation, law);
  return withReorganisation(state, { protectionEndsOn: extended < latest ? extended : latest });
}

// ---------------------------------------------------------------------------
// Plan et vote
// ---------------------------------------------------------------------------

export interface ReorganisationPlan {
  readonly repaymentShare: Rate;
  readonly years: number;
}

interface Creditor {
  readonly kind: LiabilityKind;
  readonly amount: Cents;
}

/** Chaque administration compte pour un créancier, chaque fournisseur aussi. */
function frozenCreditors(state: GameState): readonly Creditor[] {
  const creditors = new Map<string, Creditor>();
  for (const { kind, label, amount } of state.liabilities.filter((item) => item.isFrozen && isUnpaid(item))) {
    const key = kind === "supplier" ? label : kind;
    creditors.set(key, { kind, amount: (creditors.get(key)?.amount ?? 0) + amount });
  }
  return [...creditors.values()];
}

/** Chance que chaque créancier vote oui : part remboursée, durée, réputation et résultats récents. */
export function creditorApproval(state: GameState, { repaymentShare, years }: ReorganisationPlan): Rate {
  const recent = state.monthlyMetrics.slice(-3).map(({ operatingResult }) => operatingResult);
  const monthlyResult = sumCents(recent) / Math.max(1, recent.length);
  const monthlyRepayment = (frozenDebt(state) * repaymentShare) / (years * MONTHS_PER_YEAR);
  const cover = monthlyRepayment === 0 ? 2 : monthlyResult / monthlyRepayment;
  const credibility = cover >= 1.2 ? 0.2 : cover >= 0.8 ? 0 : -0.2;
  const chance = 0.25 + repaymentShare * 0.7 - (years - 1) * 0.04 + (state.company.reputation - 50) / 400 + credibility;
  return Math.min(0.95, Math.max(0.05, chance));
}

/** Un plan sous le minimum légal ou trop long ne peut pas être déposé. */
export function isPlanLegal({ repaymentShare, years }: ReorganisationPlan, law: LawConfig): boolean {
  const { planMinimumRepaymentShare, planMaxYears } = law.insolvency;
  return (
    repaymentShare >= planMinimumRepaymentShare.value &&
    repaymentShare <= 1 &&
    years >= 1 &&
    years <= planMaxYears.value
  );
}

/** Date du vote pour un plan déposé aujourd'hui. */
export const earliestPlanVote = ({ currentDate }: GameState): string => addDays(currentDate, VOTE_DELAY_DAYS);

/** Action du joueur : dépose un plan. Les créanciers votent deux semaines plus tard. */
export function proposePlan(state: GameState, plan: ReorganisationPlan, { law }: EngineConfig): GameState {
  const { status, judicialReorganisation } = state.company;
  if (status !== "judicial_reorganisation" || judicialReorganisation === null) return state;
  const voteOn = earliestPlanVote(state);
  const isTooLate = voteOn > judicialReorganisation.protectionEndsOn;
  if (judicialReorganisation.voteOn !== null || isTooLate || !isPlanLegal(plan, law)) return state;
  return withReorganisation(state, {
    proposedRepaymentShare: plan.repaymentShare,
    proposedYears: plan.years,
    voteOn,
  });
}

/** Fait avancer la procédure : vote au jour prévu, puis fin du sursis. */
export function progressReorganisation(state: GameState, config: EngineConfig): GameState {
  const { status, judicialReorganisation } = state.company;
  if (status !== "judicial_reorganisation" || judicialReorganisation === null) return state;
  if (judicialReorganisation.voteOn !== null && judicialReorganisation.voteOn <= state.currentDate) {
    return holdVote(state, judicialReorganisation, config);
  }
  if (judicialReorganisation.protectionEndsOn > state.currentDate) return state;
  const debt = frozenDebt(state);
  if (canPay(state, debt)) return closeWithFullPayment(state);
  return declareBankruptcy(state, "Le sursis est terminé sans plan homologué.", config);
}

function holdVote(state: GameState, procedure: JudicialReorganisation, config: EngineConfig): GameState {
  const { law } = config;
  const plan: ReorganisationPlan = {
    repaymentShare: procedure.proposedRepaymentShare ?? 0,
    years: procedure.proposedYears ?? 1,
  };
  const chance = creditorApproval(state, plan);
  const dice = createDice(state.rngState);
  const creditors = frozenCreditors(state);
  const supporters = creditors.filter(() => dice.roll() < chance);
  const rolled: GameState = { ...state, rngState: dice.state() };
  const majority = law.insolvency.planVoteMajority.value;
  const totalOf = (list: readonly Creditor[]): Cents => sumCents(list.map(({ amount }) => amount));
  const isApproved =
    creditors.length === 0 ||
    (supporters.length > creditors.length * majority && totalOf(supporters) >= totalOf(creditors) * majority);
  const votes = `Votes favorables : ${supporters.length} sur ${creditors.length}.`;

  if (!isApproved) {
    const rejectedPlans = procedure.rejectedPlans + 1;
    const refused = withReorganisation(rolled, { voteOn: null, rejectedPlans });
    if (rejectedPlans >= MAX_REJECTED_PLANS) {
      return declareBankruptcy(refused, `Les créanciers ont rejeté votre deuxième plan. ${votes}`, config);
    }
    return raiseEvent(refused, {
      kind: "reorganisation",
      severity: "critical",
      title: "Plan rejeté",
      body: `${votes} Il faut la majorité des créanciers et la moitié des montants. Déposez un meilleur plan avant la fin du sursis : un deuxième rejet mène à la faillite.`,
      relatedEntityId: null,
    });
  }
  const approved = applyPlan(withReorganisation(rolled, { voteOn: null, planApprovedOn: state.currentDate }), plan);
  return raiseEvent(approved, {
    kind: "reorganisation",
    severity: "critical",
    title: "Plan homologué",
    body: `${votes} Le tribunal valide le plan : vous remboursez chaque trimestre pendant ${plan.years} an${
      plan.years > 1 ? "s" : ""
    }. Une tranche impayée peut mener à la faillite.`,
    amount: sumCents(
      approved.liabilities.filter(({ planId }) => planId === REORGANISATION_PLAN_ID).map(({ amount }) => amount),
    ),
    relatedEntityId: null,
  });
}

/** Remplace les dettes gelées par des tranches trimestrielles, une série par type de créancier. */
function applyPlan(state: GameState, { repaymentShare, years }: ReorganisationPlan): GameState {
  const frozen = state.liabilities.filter((liability) => liability.isFrozen && isUnpaid(liability));
  const quarters = years * QUARTERS_PER_YEAR;
  let { nextId } = state;
  const instalments = [...new Set(frozen.map(({ kind }) => kind))].flatMap((kind) => {
    const total = sumCents(frozen.filter((liability) => liability.kind === kind).map(({ amount }) => amount));
    return splitEvenly(applyRate(total, repaymentShare), quarters).map((amount, index): Liability => ({
      id: `liability-${nextId++}`,
      kind,
      label: `Plan PRJ ${index + 1}/${quarters}`,
      amount,
      createdOn: state.currentDate,
      dueOn: addMonths(state.currentDate, (index + 1) * 3, 31),
      status: "open",
      paidOn: null,
      noticeSentOn: null,
      lateCharges: 0,
      interestUntil: null,
      planId: REORGANISATION_PLAN_ID,
      isFrozen: false,
    }));
  });
  const frozenIds = new Set(frozen.map(({ id }) => id));
  return resumeLoans({
    ...state,
    nextId,
    company: { ...state.company, status: "active" },
    liabilities: [...state.liabilities.filter(({ id }) => !frozenIds.has(id)), ...instalments],
  });
}

function closeWithFullPayment(state: GameState): GameState {
  const paid = state.liabilities
    .filter((liability) => liability.isFrozen && isUnpaid(liability))
    .reduce((current, { kind, amount, label }) => postToBank(current, kind, -amount, label), state);
  const closed: GameState = {
    ...paid,
    company: { ...paid.company, status: "active" },
    liabilities: paid.liabilities.map((liability) =>
      liability.isFrozen && isUnpaid(liability)
        ? { ...liability, isFrozen: false, status: "paid", paidOn: state.currentDate }
        : liability,
    ),
  };
  return raiseEvent(resumeLoans(closed), {
    kind: "reorganisation",
    severity: "critical",
    title: "PRJ terminée",
    body: "Le sursis a suffi : toutes les anciennes dettes sont remboursées.",
    relatedEntityId: null,
  });
}

// ---------------------------------------------------------------------------
// Faillite
// ---------------------------------------------------------------------------

/** Jugement du jeu sur les fonds propres de départ, comparés au capital conseillé du secteur. */
export const isEquityInsufficient = (startingEquity: Cents, { startingCapital }: SectorConfig): boolean =>
  startingEquity < applyRate(toCents(startingCapital.recommended), SUFFICIENT_EQUITY_SHARE);

export function bankruptcyOutcome(state: GameState, { law, sector }: EngineConfig): BankruptcyOutcome {
  const { company, finances, assets, invoices, loans, currentDate } = state;
  const receivables = sumCents(invoices.filter(isReceivable).map(grossAmount));
  const equipment = sumCents(assets.map((asset) => (asset.financing === "owned" ? asset.bookValue : 0)));
  const realisedAssets =
    Math.max(0, finances.bankBalance) +
    applyRate(receivables, RECEIVABLES_RECOVERY_SHARE) +
    applyRate(equipment, FORCED_SALE_SHARE);
  const { debts } = balanceSheet(state);
  const shortfall = Math.max(0, debts - realisedAssets);
  const base = { declaredOn: currentDate, realisedAssets, debts, shortfall };
  if (company.legalForm === "sole_proprietor") {
    return { ...base, personalLiability: shortfall, cause: shortfall > 0 ? "unlimited_liability" : "none" };
  }
  const isRecent =
    monthsBetween(company.foundedOn, currentDate) < law.incorporation.founderLiabilityYears.value * MONTHS_PER_YEAR;
  const isFounderLiable = isRecent && isEquityInsufficient(company.startingEquity, sector);
  const founderShare = isFounderLiable ? applyRate(shortfall, law.insolvency.founderLiabilityShare.value) : 0;
  const guaranteed = sumCents(
    loans.filter(({ personalGuarantee }) => personalGuarantee).map(({ outstanding }) => outstanding),
  );
  const personalLiability = Math.min(shortfall, Math.max(founderShare, guaranteed));
  return {
    ...base,
    personalLiability,
    cause: personalLiability === 0 ? "none" : founderShare >= guaranteed ? "insufficient_equity" : "personal_guarantee",
  };
}

/** Met fin à la partie : aveu du joueur, citation d'un créancier ou échec d'une PRJ. */
export function declareBankruptcy(state: GameState, reason: string, config: EngineConfig): GameState {
  if (state.company.status === "bankrupt") return state;
  const bankruptcy = bankruptcyOutcome(state, config);
  return raiseEvent(
    { ...state, company: { ...state.company, status: "bankrupt", bankruptcy } },
    {
      kind: "bankruptcy",
      severity: "critical",
      title: "Faillite prononcée",
      body: `${reason} Le tribunal désigne un curateur et l'activité s'arrête.`,
      amount: bankruptcy.shortfall,
      relatedEntityId: null,
    },
  );
}

/**
 * Suit le découvert et le défaut de paiement. Après un mois de défaut, le joueur choisit entre PRJ,
 * aveu et attente ; plus tard, un créancier cite l'entreprise en faillite.
 */
export function assessFinancialHealth(state: GameState, config: EngineConfig): GameState {
  if (state.company.status === "bankrupt") return state;
  const { insolvency } = config.law;
  const { bankBalance, overdraftSince, daysInPaymentDefault } = state.finances;
  const isProtected = state.company.status === "judicial_reorganisation";
  const isOverdrawn = bankBalance < 0;
  const isInDefault =
    state.liabilities.some(({ status }) => status === "overdue") ||
    (!isProtected && state.loans.some(({ arrearsSince }) => arrearsSince !== null));
  const defaultDays = isInDefault ? daysInPaymentDefault + 1 : 0;

  let next: GameState = {
    ...state,
    finances: {
      ...state.finances,
      overdraftSince: isOverdrawn ? (overdraftSince ?? state.currentDate) : null,
      daysInPaymentDefault: defaultDays,
    },
  };

  const isRecentlyAlerted = state.events.some(
    ({ kind, raisedOn }) =>
      kind === "overdraft_started" && daysBetween(raisedOn, state.currentDate) < OVERDRAFT_ALERT_INTERVAL_DAYS,
  );
  if (isOverdrawn && overdraftSince === null && !isRecentlyAlerted) {
    next = raiseEvent(next, {
      kind: "overdraft_started",
      severity: "critical",
      title: "Compte à découvert",
      body: "Le solde bancaire est passé sous zéro, dans la limite autorisée. Les intérêts débiteurs courent chaque jour.",
      relatedEntityId: null,
    });
  }

  const warningDays = insolvency.paymentDefaultDaysBeforeWarning.value;
  const isPlanBroken = state.liabilities.some(
    ({ planId, status, dueOn }) =>
      planId === REORGANISATION_PLAN_ID && status === "overdue" && daysBetween(dueOn, state.currentDate) >= warningDays,
  );
  if (isPlanBroken) return declareBankruptcy(next, "Le plan de réorganisation n'est plus respecté.", config);
  if (defaultDays >= insolvency.paymentDefaultDaysBeforeBankruptcy.value) {
    return declareBankruptcy(next, "Un créancier impayé a cité l'entreprise en faillite.", config);
  }
  return defaultDays === warningDays ? warnOfBankruptcy(next, config) : next;
}

function warnOfBankruptcy(state: GameState, { law }: EngineConfig): GameState {
  const { paymentDefaultDaysBeforeBankruptcy, paymentDefaultDaysBeforeWarning } = law.insolvency;
  const daysLeft = paymentDefaultDaysBeforeBankruptcy.value - paymentDefaultDaysBeforeWarning.value;
  return raiseEvent(state, {
    kind: "bankruptcy_risk",
    severity: "critical",
    title: "Cessation de paiements",
    body: `Des dettes échues restent impayées depuis un mois. Sans solution, un créancier peut vous citer en faillite dans ${daysLeft} jours.`,
    relatedEntityId: null,
    choices: [
      ...(canOpenReorganisation(state)
        ? [
            {
              id: "reorganise",
              label: "Demander une PRJ",
              effects: [{ kind: "open_judicial_reorganisation" as const }],
            },
          ]
        : []),
      { id: "hold", label: "Continuer et trouver l'argent", effects: [] },
      { id: "bankruptcy", label: "Faire aveu de faillite", effects: [{ kind: "declare_bankruptcy" }] },
    ],
    voicemailTriggerId: "accountant_bankruptcy_risk",
  });
}
