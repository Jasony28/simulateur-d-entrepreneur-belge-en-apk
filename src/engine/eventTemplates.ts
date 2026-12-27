/** Transforme un modèle d'événement du secteur en événement de partie, avec ses effets. */
import type { Cents, EventEffect, GameState, IsoDate } from "../types/game";
import { addDays } from "./calendar";
import { setPolicy } from "./mechanics";
import { toCents } from "./money";
import { takeOverEmployee } from "./staffing";
import { addLiability, buyOnCredit, changeReputation, raiseEvent, type EngineConfig } from "./state";
import { settleSubcontractor } from "./subcontractorPayment";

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
  return applyEffects(raised, template.onRaise, targetId, config);
}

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
        { label: effect.label, net: toCents(effect.amount), hasVat: true, dueOn: currentDate },
        config.law,
      );
    case "liability":
      return addLiability(
        state,
        effect.liability,
        effect.label,
        toCents(effect.amount),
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
      // PRJ : étape 5.
      return state;
  }
}

const startSickness = (state: GameState, employeeId: string | null, from: IsoDate, until: IsoDate): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employee.id === employeeId ? { ...employee, absence: { kind: "sickness", from, until } } : employee,
  ),
});

