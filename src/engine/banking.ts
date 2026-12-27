/** Crédits : demande, avis du comité, signature, mensualités et découvert. */
import type {
  Cents,
  CreditApplication,
  CreditProduct,
  EventEffect,
  GameState,
  IsoDate,
  Loan,
  Rate,
} from "../types/game";
import { acquireAsset } from "./assets";
import { addDays, addMonths, isMonthEnd, nextBusinessDay, yearOf } from "./calendar";
import { balanceSheet } from "./mechanics";
import { sumCents, toCents } from "./money";
import {
  addLiability,
  canPay,
  postToBank,
  raiseEvent,
  recordExpense,
  refreshCashPosition,
  replaceLoan,
  type EngineConfig,
} from "./state";

// Conditions commerciales de la banque du jeu, sans valeur légale.
const LENDER = "Votre banque";
const ANNUAL_RATES: Readonly<Record<CreditProduct, Rate>> = {
  investment: 0.058,
  vehicle: 0.062,
  cash_credit: 0.078,
  credit_line: 0.095,
};
const TERMS: Readonly<Record<CreditProduct, readonly number[]>> = {
  investment: [36, 60, 84],
  vehicle: [36, 48, 60],
  cash_credit: [12, 24, 36],
  credit_line: [0],
};
const REVIEW_DAYS = 5;
const MAX_DEBT_RATIO = 0.75;
const MIN_REPAYMENT_COVER = 1.2;
const MIN_CASH_IN_INSTALMENTS = 2;
const HISTORY_MONTHS = 6;
const MIN_HISTORY_MONTHS = 3;
/** Sans historique, la banque ne prête pas plus que cette part des fonds propres. */
const NEW_COMPANY_EQUITY_SHARE = 0.5;
const DAYS_PER_YEAR = 365;

export const creditTerms = (product: CreditProduct): readonly number[] => TERMS[product];
export const creditRate = (product: CreditProduct): Rate => ANNUAL_RATES[product];

/** Mensualité constante, arrondie au centime supérieur pour finir à la date prévue. */
export function monthlyInstalment(amount: Cents, annualRate: Rate, months: number): Cents {
  if (months === 0) return 0;
  const rate = annualRate / 12;
  return Math.ceil(rate === 0 ? amount / months : (amount * rate) / (1 - (1 + rate) ** -months));
}

export interface ScheduleLine {
  readonly dueOn: IsoDate;
  readonly payment: Cents;
  readonly interest: Cents;
  readonly principal: Cents;
  readonly outstanding: Cents;
}

/** Échéancier restant d'un crédit, capital et intérêts. */
export function loanSchedule(loan: Loan): readonly ScheduleLine[] {
  const lines: ScheduleLine[] = [];
  let { outstanding, nextDueOn } = loan;
  while (outstanding > 0) {
    const interest = Math.round((outstanding * loan.annualRate) / 12);
    const payment = Math.min(loan.monthlyPayment, outstanding + interest);
    if (payment <= interest) break;
    outstanding += interest - payment;
    lines.push({ dueOn: nextDueOn, payment, interest, principal: payment - interest, outstanding });
    nextDueOn = addMonths(nextDueOn, 1, loan.dueDay);
  }
  return lines;
}

export interface CreditRequest {
  readonly product: CreditProduct;
  readonly amount: Cents;
  readonly months: number;
  readonly assetTemplateId: string | null;
}

export type CreditCriterionId = "no_arrears" | "debt_ratio" | "repayment" | "available_cash";

export interface CreditCriterion {
  readonly id: CreditCriterionId;
  readonly isMet: boolean;
  /** Ratio, ou montant en centimes pour la trésorerie. */
  readonly value: number;
  readonly limit: number;
}

export interface CreditAssessment {
  readonly isApproved: boolean;
  readonly monthlyPayment: Cents;
  readonly totalInterest: Cents;
  readonly criteria: readonly CreditCriterion[];
}

/** Avis du comité de crédit : quatre critères, tous exigés. */
export function assessCredit(state: GameState, request: CreditRequest): CreditAssessment {
  const { finances, loans, liabilities, company, monthlyMetrics } = state;
  const { product, amount, months } = request;
  const monthlyPayment =
    product === "credit_line" ? Math.round(amount / 12) : monthlyInstalment(amount, creditRate(product), months);

  const hasArrears =
    company.status !== "active" ||
    liabilities.some(({ status }) => status === "overdue") ||
    loans.some(({ arrearsSince }) => arrearsSince !== null);

  const { assets, debts } = balanceSheet(state);
  const newDebt = product === "credit_line" ? Math.max(0, amount - finances.overdraftLimit) : amount;
  const debtRatio = (debts + newDebt) / Math.max(1, assets + newDebt);

  const history = monthlyMetrics.slice(-HISTORY_MONTHS);
  const ownerShare = company.legalForm === "sole_proprietor" ? company.ownerMonthlyDraw : 0;
  const monthlyCash =
    sumCents(history.map(({ operatingResult }) => operatingResult)) / Math.max(1, history.length) - ownerShare;
  const instalments =
    monthlyPayment + sumCents(loans.filter(({ outstanding }) => outstanding > 0).map((loan) => loan.monthlyPayment));
  // Une jeune entreprise n'a pas de résultats à montrer : la banque regarde ses fonds propres.
  const hasHistory = history.length >= MIN_HISTORY_MONTHS;
  const repayment: Omit<CreditCriterion, "id"> = hasHistory
    ? {
        value: monthlyCash / Math.max(1, instalments),
        limit: MIN_REPAYMENT_COVER,
        isMet: monthlyCash >= instalments * MIN_REPAYMENT_COVER,
      }
    : {
        value: Math.max(0, (assets - debts) / Math.max(1, newDebt)),
        limit: 1 / NEW_COMPANY_EQUITY_SHARE,
        isMet: newDebt <= (assets - debts) * NEW_COMPANY_EQUITY_SHARE,
      };

  const minimumCash = monthlyPayment * MIN_CASH_IN_INSTALMENTS;
  const criteria: readonly CreditCriterion[] = [
    { id: "no_arrears", isMet: !hasArrears, value: hasArrears ? 1 : 0, limit: 0 },
    { id: "debt_ratio", isMet: debtRatio <= MAX_DEBT_RATIO, value: debtRatio, limit: MAX_DEBT_RATIO },
    { id: "repayment", ...repayment },
    {
      id: "available_cash",
      isMet: finances.availableCash >= minimumCash,
      value: finances.availableCash,
      limit: minimumCash,
    },
  ];
  return {
    isApproved: criteria.every(({ isMet }) => isMet),
    monthlyPayment,
    totalInterest: product === "credit_line" ? 0 : Math.max(0, monthlyPayment * months - amount),
    criteria,
  };
}

/** Montant à emprunter pour un matériel : son prix HTVA. L'entreprise avance la TVA. */
export function assetCreditAmount(templateId: string, { sector }: EngineConfig): Cents | null {
  const template = sector.assets.find(({ id }) => id === templateId);
  return template === undefined ? null : toCents(template.purchasePrice);
}

/** Action du joueur : dépose une demande. Le comité répond après quelques jours ouvrables. */
export function requestCredit(state: GameState, request: CreditRequest, config: EngineConfig): GameState {
  const { product, amount, months, assetTemplateId } = request;
  if (state.finances.creditApplication !== null || state.company.status === "bankrupt") return state;
  if (amount <= 0 || !TERMS[product].includes(months)) return state;
  if (product === "credit_line" && amount <= state.finances.overdraftLimit) return state;
  if (assetTemplateId !== null && assetCreditAmount(assetTemplateId, config) !== amount) return state;
  const application: CreditApplication = {
    id: `credit-${state.nextId}`,
    product,
    amount,
    months,
    assetTemplateId,
    annualRate: creditRate(product),
    decisionOn: nextBusinessDay(addDays(state.currentDate, REVIEW_DAYS), config.law),
    status: "pending",
  };
  return {
    ...state,
    nextId: state.nextId + 1,
    finances: { ...state.finances, creditApplication: application },
  };
}

const REFUSAL_REASONS: Readonly<Record<CreditCriterionId, string>> = {
  no_arrears: "des paiements en retard ou une PRJ en cours",
  debt_ratio: "un endettement trop élevé",
  repayment: "une capacité de remboursement trop faible",
  available_cash: "une trésorerie réellement disponible trop basse",
};

const signature = (accept: boolean): readonly EventEffect[] => [{ kind: "sign_credit", accept }];

/** Le comité se prononce sur la situation du jour, pas sur celle de la demande. */
export function decideCreditApplication(state: GameState): GameState {
  const application = state.finances.creditApplication;
  if (application === null || application.status !== "pending" || application.decisionOn > state.currentDate)
    return state;
  const { isApproved, criteria, monthlyPayment } = assessCredit(state, application);
  const setApplication = (creditApplication: CreditApplication | null): GameState => ({
    ...state,
    finances: { ...state.finances, creditApplication },
  });
  if (!isApproved) {
    const reasons = criteria.filter(({ isMet }) => !isMet).map(({ id }) => REFUSAL_REASONS[id]);
    return raiseEvent(setApplication(null), {
      kind: "loan_refused",
      severity: "critical",
      title: "Crédit refusé",
      body: `Le comité de crédit invoque ${reasons.join(", ")}. Vous pourrez déposer une nouvelle demande.`,
      amount: application.amount,
      relatedEntityId: application.id,
      voicemailTriggerId: "banker_loan_refused",
    });
  }
  const isLine = application.product === "credit_line";
  return raiseEvent(setApplication({ ...application, status: "offered" }), {
    kind: "loan_approved",
    severity: "critical",
    title: "Crédit accordé",
    body: isLine
      ? "La banque accepte de porter votre découvert autorisé à ce montant. Les intérêts ne courent que sur les jours en négatif."
      : `La banque attend votre signature : ${application.months} mensualités de ${Math.ceil(monthlyPayment / 100)} €.`,
    amount: application.amount,
    relatedEntityId: application.id,
    choices: [
      { id: "sign", label: isLine ? "Signer la ligne de crédit" : "Signer le crédit", effects: signature(true) },
      { id: "decline", label: "Renoncer", effects: signature(false) },
    ],
    voicemailTriggerId: "banker_loan_approved",
  });
}

/** Réponse à l'offre : verse les fonds, achète le matériel prévu ou relève la limite de découvert. */
export function signCredit(state: GameState, accept: boolean, config: EngineConfig): GameState {
  const application = state.finances.creditApplication;
  if (application === null || application.status !== "offered") return state;
  const closed: GameState = { ...state, finances: { ...state.finances, creditApplication: null } };
  if (!accept) return closed;
  const { product, amount, annualRate, months, assetTemplateId } = application;
  if (product === "credit_line") {
    return refreshCashPosition({ ...closed, finances: { ...closed.finances, overdraftLimit: amount } });
  }
  const { currentDate, company } = closed;
  const dueDay = Number(currentDate.slice(8));
  const loan: Loan = {
    id: `loan-${closed.nextId}`,
    lender: LENDER,
    kind: product,
    principal: amount,
    outstanding: amount,
    annualRate,
    monthlyPayment: monthlyInstalment(amount, annualRate, months),
    nextDueOn: addMonths(currentDate, 1, dueDay),
    dueDay,
    arrearsSince: null,
    // Une banque demande la caution du dirigeant quand la société n'a pas encore fait ses preuves.
    personalGuarantee: company.legalForm === "srl" && yearOf(currentDate) - yearOf(company.foundedOn) < 3,
  };
  const funded = postToBank(
    { ...closed, nextId: closed.nextId + 1, loans: [...closed.loans, loan] },
    "loan",
    amount,
    "Versement du crédit",
  );
  if (assetTemplateId === null) return refreshCashPosition(funded);
  const equipped = acquireAsset(funded, assetTemplateId, "owned", config);
  if (equipped !== funded) return equipped;
  // Le matériel n'est plus payable : le crédit, lié à cet achat, n'est pas versé.
  return raiseEvent(closed, {
    kind: "loan_refused",
    severity: "warning",
    title: "Crédit annulé",
    body: "Vous n'avez plus de quoi payer la TVA du matériel : l'achat et le crédit sont annulés.",
    relatedEntityId: null,
  });
}

/** Prélève les mensualités. Un impayé est représenté chaque jour jusqu'au paiement. */
export function payLoanInstalments(state: GameState): GameState {
  // Pendant le sursis d'une PRJ, les remboursements sont suspendus.
  if (state.company.status === "judicial_reorganisation") return state;
  return state.loans.reduce((current, loan) => {
    if (loan.outstanding <= 0 || loan.nextDueOn > current.currentDate) return current;

    const interest = Math.round((loan.outstanding * loan.annualRate) / 12);
    const payment = Math.min(loan.monthlyPayment, loan.outstanding + interest);

    if (!canPay(current, payment)) {
      if (loan.arrearsSince !== null) return current;
      return raiseEvent(replaceLoan(current, { ...loan, arrearsSince: current.currentDate }), {
        kind: "loan_payment_missed",
        severity: "critical",
        title: "Mensualité refusée",
        body: `${loan.lender} n'a pas pu prélever la mensualité du crédit.`,
        amount: payment,
        relatedEntityId: loan.id,
        voicemailTriggerId: "banker_overdraft_limit",
      });
    }

    const updated: Loan = {
      ...loan,
      outstanding: loan.outstanding + interest - payment,
      nextDueOn: addMonths(loan.nextDueOn, 1, loan.dueDay),
      arrearsSince: null,
    };
    const paid = postToBank(replaceLoan(current, updated), "loan", -payment, `Mensualité ${loan.lender}`);
    return recordExpense(paid, interest);
  }, state);
}

/** Reprise après une PRJ : les intérêts de la suspension s'ajoutent au capital. */
export function resumeLoans(state: GameState): GameState {
  return state.loans.reduce((current, loan) => {
    let updated: Loan = { ...loan, arrearsSince: null };
    let interest = 0;
    while (updated.outstanding > 0 && updated.nextDueOn <= state.currentDate) {
      const monthly = Math.round((updated.outstanding * updated.annualRate) / 12);
      interest += monthly;
      updated = {
        ...updated,
        outstanding: updated.outstanding + monthly,
        nextDueOn: addMonths(updated.nextDueOn, 1, updated.dueDay),
      };
    }
    return recordExpense(replaceLoan(current, updated), interest);
  }, state);
}

/** Intérêts débiteurs : comptés chaque jour en négatif, facturés en fin de mois. */
export function chargeOverdraftInterest(state: GameState): GameState {
  const { bankBalance, overdraftInterest } = state.finances;
  const daily = Math.round((Math.max(0, -bankBalance) * ANNUAL_RATES.credit_line) / DAYS_PER_YEAR);
  const total = overdraftInterest + daily;
  if (!isMonthEnd(state.currentDate)) {
    return daily === 0 ? state : { ...state, finances: { ...state.finances, overdraftInterest: total } };
  }
  const reset: GameState = { ...state, finances: { ...state.finances, overdraftInterest: 0 } };
  return recordExpense(addLiability(reset, "supplier", "Intérêts débiteurs", total, state.currentDate), total);
}
