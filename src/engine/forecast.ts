/** Prévisions affichées au joueur : prochaines échéances et risque de découvert. */
import type { Cents, GameState, IsoDate } from "../types/game";
import { computeDirectorPayslip, computePayrollRun, type PayrollRun } from "./belgianPayroll";
import { computeVatReturn, peppolMonthlyCharge } from "./belgianTax";
import { addDays, addMonths, monthEndOf, monthOf } from "./calendar";
import { nextDoubleHolidayPay, researchExemption } from "./mechanics";
import { sumCents } from "./money";
import { ownerQuarterlyContribution } from "./simulation";
import { grossAmount, isReceivable, type EngineConfig } from "./state";

export interface Deadline {
  readonly label: string;
  readonly dueOn: IsoDate;
  readonly amount: Cents;
  readonly isOverdue: boolean;
  /** Vrai si le montant peut encore bouger d'ici la déclaration. */
  readonly isEstimate: boolean;
}

/** Paie attendue à la fin de ce mois pour l'équipe actuelle. */
export const currentMonthPayroll = (state: GameState, { law, sector }: EngineConfig): PayrollRun =>
  computePayrollRun(state.employees, monthEndOf(addDays(state.currentDate, 1)), sector.jointCommittee, law);

/** Dettes connues et montants en cours d'accumulation, de la plus proche à la plus lointaine. */
export function upcomingDeadlines(state: GameState, config: EngineConfig): readonly Deadline[] {
  const { law } = config;
  const { currentDate, company, finances } = state;
  const { accruals } = finances;
  // Les dettes de fin de mois naissent à la clôture : le dernier jour, elles visent le mois suivant.
  const monthEnd = monthEndOf(addDays(currentDate, 1));
  const quarterEnd = addMonths(monthEnd, (3 - (monthOf(monthEnd) % 3)) % 3, 31);

  const known = state.liabilities
    .filter(({ status, amount }) => status !== "paid" && amount > 0)
    .map(({ label, dueOn, amount, status }) => ({
      label,
      dueOn,
      amount,
      isOverdue: status === "overdue",
      isEstimate: false,
    }));

  const estimate = (label: string, dueOn: IsoDate, amount: Cents): Deadline => ({
    label,
    dueOn,
    amount,
    isOverdue: false,
    isEstimate: true,
  });
  const vatPeriodEnd = company.vatRegime === "monthly" ? monthEnd : quarterEnd;
  const vat = computeVatReturn(
    accruals.outputVat,
    accruals.deductibleVat,
    company.vatRegime === "monthly" ? "monthly" : "quarterly",
    vatPeriodEnd,
    law,
  );
  const payroll = currentMonthPayroll(state, config);
  const exemption = researchExemption(state, payroll, config);
  const doublePay = nextDoubleHolidayPay(state, config);
  const peppol = peppolMonthlyCharge(monthEnd, company.vatRegime, law);
  const ownerNet =
    company.legalForm === "srl"
      ? computeDirectorPayslip(company.ownerMonthlyDraw, law).net
      : company.ownerMonthlyDraw;

  const estimates = [
    estimate("Salaires nets du mois", monthEnd, payroll.netWages),
    estimate(company.legalForm === "srl" ? "Rémunération du dirigeant" : "Prélèvement privé", monthEnd, ownerNet),
    estimate("Abonnement Peppol", monthEnd, peppol.net + peppol.vat),
    estimate("TVA de la période en cours", vat.dueOn, vat.amountDue),
    estimate(
      "Précompte professionnel",
      addMonths(monthEnd, 1, law.withholdingTax.monthlyDueDay.value),
      accruals.withholdingTax + payroll.withholdingTax - exemption,
    ),
    estimate(
      "ONSS du trimestre en cours",
      addMonths(quarterEnd, 1, law.employerContributions.dueDayAfterQuarter.value),
      accruals.socialSecurity + payroll.socialSecurity,
    ),
    estimate("Cotisations sociales du dirigeant", quarterEnd, ownerQuarterlyContribution(state, quarterEnd, law)),
    // Compris dans les salaires nets quand il tombe ce mois-ci.
    ...(doublePay !== null && doublePay.dueOn > monthEnd
      ? [estimate("Double pécule de vacances (brut)", doublePay.dueOn, doublePay.amount)]
      : []),
  ].filter(({ amount }) => amount > 0);

  return [...known, ...estimates].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

export type OverdraftRiskLevel = "low" | "medium" | "high";

export interface CashForecast {
  readonly lowestBalance: Cents;
  readonly lowestOn: IsoDate;
  readonly risk: OverdraftRiskLevel;
}

/** Projette la banque sur `days` jours, en supposant que les clients paient à l'échéance. */
export function forecastCash(state: GameState, config: EngineConfig, days = 45): CashForecast {
  const { currentDate, finances } = state;
  const until = addDays(currentDate, days);
  const outgoing = upcomingDeadlines(state, config).map(({ dueOn, amount }) => ({ on: dueOn, amount: -amount }));
  // Une facture déjà en retard n'est pas comptée : rien ne dit quand elle sera payée.
  const incoming = state.invoices
    .filter((invoice) => isReceivable(invoice) && invoice.dueOn >= currentDate)
    .map((invoice) => ({ on: invoice.dueOn, amount: grossAmount(invoice) }));
  const movements = [...outgoing, ...incoming]
    .filter(({ on }) => on <= until)
    .sort((a, b) => a.on.localeCompare(b.on) || a.amount - b.amount);

  let balance = finances.bankBalance;
  let lowestBalance = balance;
  let lowestOn = currentDate;
  for (const { on, amount } of movements) {
    balance += amount;
    if (balance < lowestBalance) {
      lowestBalance = balance;
      lowestOn = on;
    }
  }
  const monthlyOutflow = -sumCents(outgoing.filter(({ on }) => on <= addDays(currentDate, 30)).map((m) => m.amount));
  const risk = lowestBalance < 0 ? "high" : lowestBalance < monthlyOutflow / 2 ? "medium" : "low";
  return { lowestBalance, lowestOn, risk };
}
