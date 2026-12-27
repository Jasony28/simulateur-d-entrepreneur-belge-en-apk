/** Transforme un modèle d'événement du secteur en événement de partie, avec ses effets. */
import type { Cents, Employee, EventEffect, GameState, IsoDate, Rate } from "../types/game";
import { signCredit } from "./banking";
import { resignationNoticeWeeks } from "./belgianPayroll";
import { vatOn } from "./belgianTax";
import { addDays, monthsBetween } from "./calendar";
import { issueCreditNote } from "./collections";
import { negotiatePaymentPlan } from "./debts";
import { declareBankruptcy, openReorganisation } from "./insolvency";
import { setPolicy, shockFuelPrice } from "./mechanics";
import { applyRate, sumCents } from "./money";
import { negotiateQuote } from "./quotes";
import { createDice } from "./random";
import { scaledCents } from "./scaling";
import { takeOverEmployee } from "./staffing";
import { addLiability, buyOnCredit, changeReputation, raiseEvent, recordExpense, revenueWhere, type EngineConfig } from "./state";
import { settleSubcontractor } from "./subcontractorPayment";

const YEAR_IN_DAYS = 365;
const ADJUSTMENT_DUE_DAYS = 30;
const TARGET_PLACEHOLDER = "{cible}";

export function raiseTemplateEvent(
  state: GameState,
  templateId: string,
  targetId: string | null,
  targetName: string,
  config: EngineConfig,
  amount: Cents | null = null,
): GameState {
  const template = config.sector.events.find(({ id }) => id === templateId);
  if (template === undefined) return state;
  const raised = raiseEvent(state, {
    templateId: template.id,
    kind: template.kind,
    severity: template.severity,
    title: template.title,
    body: template.body.replaceAll(TARGET_PLACEHOLDER, targetName),
    amount,
    relatedEntityId: targetId,
    choices: template.choices,
    voicemailTriggerId: template.voicemailTriggerId,
  });
  const applied = applyEffects(raised, template.onRaise, targetId, config);
  const owed = unpaidDebts(applied) - unpaidDebts(raised);
  if (amount !== null || owed <= 0) return applied;
  // Ce que l'événement coûte tout de suite s'affiche avec lui.
  const raisedId = raised.events.at(-1)?.id;
  return {
    ...applied,
    events: applied.events.map((event) => (event.id === raisedId ? { ...event, amount: owed } : event)),
  };
}

const unpaidDebts = ({ liabilities }: GameState): Cents =>
  sumCents(liabilities.filter(({ status }) => status !== "paid").map(({ amount }) => amount));

export const applyEffects = (
  state: GameState,
  effects: readonly EventEffect[],
  targetId: string | null,
  config: EngineConfig,
): GameState => effects.reduce((current, effect) => applyEffect(current, effect, targetId, config), state);

function applyEffect(
  state: GameState,
  effect: EventEffect,
  targetId: string | null,
  config: EngineConfig,
): GameState {
  const { currentDate } = state;
  switch (effect.kind) {
    case "cost":
      return buyOnCredit(
        state,
        { label: effect.label, net: scaledCents(state, effect.amount, targetId, config), hasVat: true, dueOn: currentDate },
        config.law,
      );
    case "liability":
      return addLiability(
        state,
        effect.liability,
        effect.label,
        scaledCents(state, effect.amount, targetId, config),
        addDays(currentDate, effect.dueInDays),
      );
    case "reputation":
      return changeReputation(state, effect.delta);
    case "employee_absence":
      return startSickness(state, targetId, currentDate, addDays(currentDate, effect.days - 1));
    case "payment_delay":
      return {
        ...state,
        invoices: state.invoices.map((invoice) =>
          invoice.id === targetId && invoice.expectedPaymentOn !== null
            ? { ...invoice, expectedPaymentOn: addDays(invoice.expectedPaymentOn, effect.days) }
            : invoice,
        ),
      };
    case "take_over_employee":
      return takeOverEmployee(state, effect.wageCategoryCode, effect.workShare, config);
    case "set_policy":
      return setPolicy(state, effect.policy, effect.value);
    case "pay_subcontractor":
      return targetId === null ? state : settleSubcontractor(state, targetId, effect.withhold, config);
    case "open_judicial_reorganisation":
      return openReorganisation(state, config);
    case "declare_bankruptcy":
      return declareBankruptcy(state, "Vous avez fait aveu de faillite.", config);
    case "sign_credit":
      return signCredit(state, effect.accept, config);
    case "payment_plan":
      return targetId === null ? state : negotiatePaymentPlan(state, targetId, effect.months, config);
    case "negotiate_quote":
      return targetId === null ? state : negotiateQuote(state, targetId, effect.answer, config);
    case "credit_note":
      return targetId === null ? state : issueCreditNote(state, targetId, effect.share);
    case "raise_wage":
      return updateEmployee(state, targetId, (employee) => ({
        ...employee,
        grossRate: Math.round(employee.grossRate * (1 + effect.rate)),
      }));
    case "employee_resigns":
      return updateEmployee(state, targetId, (employee) => ({
        ...employee,
        endsOn: addDays(
          currentDate,
          resignationNoticeWeeks(monthsBetween(employee.startsOn, currentDate), config.law) * 7,
        ),
      }));
    case "vehicle_out_of_service":
      return {
        ...state,
        assets: state.assets.map((asset) =>
          asset.id === targetId ? { ...asset, unavailableUntil: addDays(currentDate, effect.days) } : asset,
        ),
      };
    case "material_shock":
      return {
        ...state,
        operations: {
          ...state.operations,
          materialShock: { rate: effect.rate, until: addDays(currentDate, effect.days) },
        },
      };
    case "fuel_shock":
      return shockFuelPrice(state, effect.rate, config);
    case "tax_adjustment":
      return adjustVat(state, effect.revenueShare, config);
    case "schedule":
      return scheduleOutcome(state, effect, targetId);
  }
}

/** Le travailleur visé peut être parti entre-temps : l'effet est alors ignoré. */
const updateEmployee = (
  state: GameState,
  employeeId: string | null,
  change: (employee: Employee) => Employee,
): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employee.id === employeeId && employee.endsOn === null ? change(employee) : employee,
  ),
});

/** Déductions rejetées : la TVA est une charge, l'amende s'y ajoute. */
function adjustVat(state: GameState, revenueShare: Rate, { law }: EngineConfig): GameState {
  const since = addDays(state.currentDate, -YEAR_IN_DAYS);
  const rejected = applyRate(revenueWhere(state, ({ issuedOn }) => issuedOn >= since), revenueShare);
  const vat = vatOn(rejected, "standard_21", law);
  const dueOn = addDays(state.currentDate, ADJUSTMENT_DUE_DAYS);
  const adjusted = recordExpense(addLiability(state, "vat", "Redressement TVA", vat, dueOn), vat);
  return addLiability(adjusted, "fine", "Amende TVA", applyRate(vat, law.vat.underchargedVatPenaltyRate.value), dueOn);
}

/** Tire l'issue tout de suite ; le joueur ne la découvre qu'à la date prévue. */
function scheduleOutcome(
  state: GameState,
  { days, outcomes }: Extract<EventEffect, { kind: "schedule" }>,
  targetId: string | null,
): GameState {
  const dice = createDice(state.rngState);
  let remaining = dice.roll() * outcomes.reduce((total, { weight }) => total + weight, 0);
  const outcome = outcomes.find(({ weight }) => (remaining -= weight) < 0) ?? outcomes.at(-1);
  if (outcome === undefined) return state;
  return scheduleEvent({ ...state, rngState: dice.state() }, outcome.templateId, days, targetId);
}

export const scheduleEvent = (
  state: GameState,
  templateId: string,
  days: number,
  targetId: string | null,
): GameState => ({
  ...state,
  operations: {
    ...state.operations,
    scheduledEvents: [
      ...state.operations.scheduledEvents,
      { templateId, dueOn: addDays(state.currentDate, days), targetId, targetName: targetNameOf(state, targetId) },
    ],
  },
});

/** Nom affiché plus tard, relevé maintenant : la cible peut disparaître avant l'échéance. */
function targetNameOf(state: GameState, targetId: string | null): string {
  const invoice = state.invoices.find(({ id }) => id === targetId);
  const named = [
    state.customers.find(({ id }) => id === invoice?.customerId)?.name,
    state.employees.find(({ id }) => id === targetId)?.name,
    state.assets.find(({ id }) => id === targetId)?.label,
  ];
  return named.find((name) => name !== undefined) ?? "";
}

const startSickness = (state: GameState, employeeId: string | null, from: IsoDate, until: IsoDate): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employee.id === employeeId ? { ...employee, absence: { kind: "sickness", from, until } } : employee,
  ),
});

