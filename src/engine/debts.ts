/** Dettes en retard : intérêts, mise en demeure et plans d'apurement. */
import type { Cents, GameState, LawConfig, Liability, LiabilityKind, Rate } from "../types/game";
import { addDays, addMonths, daysBetween, isMonthEnd } from "./calendar";
import { applyRate, toCents } from "./money";
import { formalNoticeSeverity } from "./pacing";
import {
  canPay,
  changeReputation,
  postToBank,
  raiseEvent,
  recordExpense,
  refreshCashPosition,
  replaceLiability,
  type EngineConfig,
} from "./state";

const DAYS_PER_YEAR = 365;
const NOTICE_AFTER_DAYS = 15;
const SUPPLIER_PLAN_MONTHS = 3;
/** Sous cette réputation, un fournisseur n'accorde plus d'étalement. */
const SUPPLIER_MINIMUM_REPUTATION = 40;
/** Tranches du plan homologué par le tribunal. */
export const REORGANISATION_PLAN_ID = "reorganisation";

function interestRate(kind: LiabilityKind, law: LawConfig): Rate {
  switch (kind) {
    case "vat":
      return law.lateCharges.vatInterestRate.value;
    case "withholding_tax":
    case "corporate_tax":
    case "personal_income_tax":
      return law.lateCharges.taxInterestRate.value;
    case "social_security":
      return law.lateCharges.onssInterestRate.value;
    case "self_employed_contributions":
      return law.selfEmployedContributions.latePenaltyRate.value * 4;
    case "supplier":
      return law.invoicing.lateInterestRate.value;
    case "wages":
    case "fine":
      return 0;
  }
}

/** Ajoute des frais de retard à une dette : ils sont une charge et augmentent le montant à payer. */
function addLateCharges(state: GameState, liability: Liability, charges: Cents): GameState {
  const grown = { ...liability, amount: liability.amount + charges, lateCharges: liability.lateCharges + charges };
  return recordExpense(replaceLiability(state, grown), charges);
}

/** Compte les intérêts simples jusqu'à aujourd'hui, sur la dette de départ. */
export function accrueLateInterest(state: GameState, liability: Liability, law: LawConfig): GameState {
  if (liability.status !== "overdue" || liability.isFrozen || liability.amount <= 0) return state;
  const days = daysBetween(liability.interestUntil ?? liability.dueOn, state.currentDate);
  const principal = liability.amount - liability.lateCharges;
  const interest = Math.round((principal * interestRate(liability.kind, law) * Math.max(0, days)) / DAYS_PER_YEAR);
  return addLateCharges(state, { ...liability, interestUntil: state.currentDate }, interest);
}

/** Le dernier jour du mois, les intérêts s'ajoutent aux dettes en retard. */
export function chargeLateInterest(state: GameState, { law }: EngineConfig): GameState {
  if (!isMonthEnd(state.currentDate)) return state;
  return state.liabilities.reduce((current, liability) => accrueLateInterest(current, liability, law), state);
}

/** Paie les dettes échues, la plus ancienne d'abord, dans la limite du découvert autorisé. */
export function settleDueLiabilities(state: GameState, { law }: EngineConfig): GameState {
  const due = state.liabilities
    .filter(({ status, dueOn, isFrozen }) => status !== "paid" && !isFrozen && dueOn <= state.currentDate)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));

  const missed: Liability[] = [];
  const settled = due.reduce((current, liability) => {
    const charged = accrueLateInterest(current, liability, law);
    const owed = charged.liabilities.find(({ id }) => id === liability.id) ?? liability;
    if (canPay(charged, owed.amount)) {
      const paid: Liability = { ...owed, status: "paid", paidOn: current.currentDate };
      return postToBank(replaceLiability(charged, paid), owed.kind, -owed.amount, owed.label);
    }
    if (liability.status === "overdue") return current;
    missed.push(liability);
    const late = replaceLiability(current, { ...liability, status: "overdue" });
    return liability.planId === null || liability.planId === REORGANISATION_PLAN_ID
      ? late
      : cancelPlan(late, liability, liability.planId);
  }, state);

  const largest = largestOf(missed);
  if (largest === undefined) return settled;
  const others = missed.length - 1;
  return raiseEvent(settled, {
    kind: "liability_missed",
    severity: "critical",
    title: "Paiement impossible",
    body: `La banque refuse le paiement : ${largest.label}${
      others > 0 ? `, et ${others} autre${others > 1 ? "s" : ""} dette${others > 1 ? "s" : ""}` : ""
    }. Les intérêts de retard commencent à courir.`,
    amount: missed.reduce((total, { amount }) => total + amount, 0),
    relatedEntityId: largest.id,
    voicemailTriggerId: "banker_overdraft_limit",
  });
}

const largestOf = (liabilities: readonly Liability[]): Liability | undefined =>
  [...liabilities].sort((a, b) => b.amount - a.amount)[0];

/** Une tranche manquée : tout le solde redevient exigible et ce créancier n'accorde plus de plan. */
function cancelPlan(state: GameState, missed: Liability, planId: string): GameState {
  const { brokenPlans } = state.finances;
  return {
    ...state,
    finances: {
      ...state.finances,
      brokenPlans: brokenPlans.includes(missed.kind) ? brokenPlans : [...brokenPlans, missed.kind],
    },
    liabilities: state.liabilities.map((liability) =>
      liability.planId === planId && liability.status !== "paid"
        ? { ...liability, planId: null, status: "overdue", dueOn: state.currentDate }
        : liability,
    ),
  };
}

export type PlanObstacle = "not_negotiable" | "already_planned" | "plan_broken" | "reputation";

export function paymentPlanObstacle(state: GameState, liability: Liability): PlanObstacle | null {
  const { kind, planId, amount, isFrozen, status } = liability;
  if (kind === "wages" || kind === "fine" || amount <= 0 || isFrozen || status === "paid") return "not_negotiable";
  if (planId !== null) return "already_planned";
  if (state.finances.brokenPlans.includes(kind)) return "plan_broken";
  return kind === "supplier" && state.company.reputation < SUPPLIER_MINIMUM_REPUTATION ? "reputation" : null;
}

/** Durées que ce créancier accepte, en mois. */
export function paymentPlanMonths({ kind }: Liability, law: LawConfig): readonly number[] {
  if (kind === "supplier") return [SUPPLIER_PLAN_MONTHS];
  const isSocial = kind === "social_security" || kind === "self_employed_contributions";
  const longest = (isSocial ? law.lateCharges.onssPlanMaxMonths : law.lateCharges.taxPlanMaxMonths).value;
  return [longest / 4, longest / 2, longest];
}

/** Tranches mensuelles, intérêts du plan compris. */
export function planInstalments(liability: Liability, months: number, law: LawConfig): readonly Cents[] {
  const principal = liability.amount - liability.lateCharges;
  // En moyenne, le capital reste dû la moitié de la durée du plan.
  const interest = applyRate(principal, (interestRate(liability.kind, law) * (months + 1)) / 24);
  return splitEvenly(liability.amount + interest, months);
}

export function splitEvenly(total: Cents, parts: number): readonly Cents[] {
  const part = Math.floor(total / parts);
  return Array.from({ length: parts }, (_, index) => (index === parts - 1 ? total - part * (parts - 1) : part));
}

/** Action du joueur : étale une dette. Sans effet si le créancier refuse. */
export function negotiatePaymentPlan(
  state: GameState,
  liabilityId: string,
  months: number,
  { law }: EngineConfig,
): GameState {
  const existing = state.liabilities.find(({ id }) => id === liabilityId);
  if (existing === undefined || paymentPlanObstacle(state, existing) !== null) return state;
  if (!paymentPlanMonths(existing, law).includes(months)) return state;

  const charged = accrueLateInterest(state, existing, law);
  const liability = charged.liabilities.find(({ id }) => id === liabilityId) ?? existing;
  const amounts = planInstalments(liability, months, law);
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  const planId = `plan-${charged.nextId}`;
  const day = Number(state.currentDate.slice(8));
  const instalments = amounts.map((amount, index): Liability => ({
    ...liability,
    id: `liability-${charged.nextId + 1 + index}`,
    label: `Plan ${index + 1}/${months} : ${liability.label}`,
    amount,
    dueOn: addMonths(state.currentDate, index + 1, day),
    status: "open",
    lateCharges: 0,
    interestUntil: null,
    planId,
  }));
  const planned: GameState = {
    ...charged,
    nextId: charged.nextId + 1 + months,
    liabilities: [...charged.liabilities.filter(({ id }) => id !== liabilityId), ...instalments],
  };
  return refreshCashPosition(
    raiseEvent(recordExpense(planned, total - liability.amount), {
      kind: "payment_plan",
      severity: "info",
      title: "Plan d'apurement accordé",
      body: `${liability.label} : ${months} mensualités. Une seule tranche manquée annule le plan.`,
      amount: total,
      relatedEntityId: planId,
    }),
  );
}

/** Après quinze jours de retard, la mise en demeure ajoute les frais prévus et demande une décision. */
export function sendFormalNotices(state: GameState, { law }: EngineConfig): GameState {
  const { currentDate } = state;
  const noticed = state.liabilities.filter(
    ({ status, noticeSentOn, isFrozen, kind, dueOn }) =>
      status === "overdue" &&
      noticeSentOn === null &&
      !isFrozen &&
      kind !== "wages" &&
      daysBetween(dueOn, currentDate) >= NOTICE_AFTER_DAYS,
  );
  if (noticed.length === 0) return state;
  const charged = noticed.reduce((current, liability) => {
    const marked = { ...liability, noticeSentOn: currentDate };
    return addLateCharges(current, marked, noticeCharges(liability, law));
  }, state);

  // Une seule décision par jour, sur la plus grosse dette ; les autres se traitent dans Banque.
  const ids = new Set(noticed.map(({ id }) => id));
  const target = largestOf(charged.liabilities.filter(({ id }) => ids.has(id)));
  if (target === undefined) return charged;
  const months = paymentPlanObstacle(charged, target) === null ? paymentPlanMonths(target, law) : [];
  const isSupplier = target.kind === "supplier";
  const warned = isSupplier ? changeReputation(charged, -3) : charged;
  return raiseEvent(warned, {
    kind: "formal_notice",
    severity: formalNoticeSeverity(state, isSupplier),
    title: "Mise en demeure",
    body: `${isSupplier ? "Un fournisseur" : "L'administration"} réclame : ${target.label}, ${Math.max(
      NOTICE_AFTER_DAYS,
      daysBetween(target.dueOn, currentDate),
    )} jours de retard. Frais et intérêts sont compris dans ce montant.${
      months.length === 0 ? " Aucun étalement n'est possible pour cette dette." : ""
    }`,
    amount: target.amount,
    relatedEntityId: target.id,
    choices:
      months.length === 0
        ? []
        : [
            ...months.map((count) => ({
              id: `plan_${count}`,
              label: `Négocier un plan sur ${count} mois`,
              effects: [{ kind: "payment_plan" as const, months: count }],
            })),
            { id: "wait", label: "Payer dès que possible", effects: [] },
          ],
    voicemailTriggerId: "accountant_unpaid_debt",
  });
}

function noticeCharges({ kind, amount, lateCharges }: Liability, law: LawConfig): Cents {
  if (kind === "supplier") return toCents(law.invoicing.lateFixedCompensation.value);
  return kind === "social_security" ? applyRate(amount - lateCharges, law.lateCharges.onssSurchargeRate.value) : 0;
}

const REGULARISATION_NOTICE_DAYS = 60;

/** Deux mois avant l'échéance, le décompte définitif des cotisations du dirigeant arrive. */
export function announceRegularisations(state: GameState): GameState {
  const noticeFor = addDays(state.currentDate, REGULARISATION_NOTICE_DAYS);
  return state.liabilities
    .filter(
      ({ kind, dueOn, createdOn, status, amount }) =>
        kind === "self_employed_contributions" &&
        status === "open" &&
        amount > 0 &&
        dueOn === noticeFor &&
        daysBetween(createdOn, dueOn) > DAYS_PER_YEAR,
    )
    .reduce(
      (current, liability) =>
        raiseEvent(current, {
          kind: "contribution_regularisation",
          severity: "critical",
          title: "Régularisation des cotisations",
          body: `${liability.label} : votre caisse a comparé vos cotisations provisoires à votre revenu réel. Le solde est dû dans deux mois.`,
          amount: liability.amount,
          relatedEntityId: liability.id,
        }),
      state,
    );
}
