/** Aléas du secteur, contrôle ONSS et décisions du joueur. */
import type { EventRequirement, GameState, RandomEventTemplate } from "../types/game";
import { dimonaExposure, dimonaSanction } from "./belgianPayroll";
import { addDays, daysBetween, isBusinessDay, yearMonthOf } from "./calendar";
import { applyEffects, raiseTemplateEvent } from "./eventTemplates";
import { createDice } from "./random";
import { isAtWork } from "./staffing";
import { addLiability, refreshCashPosition, type EngineConfig } from "./state";

const BUSINESS_DAYS_PER_MONTH = 21;
const FINE_DUE_DAYS = 30;
/** Un retard annoncé concerne une facture qui arrive à échéance dans ces jours-ci. */
const PENDING_INVOICE_HORIZON_DAYS = 10;

interface Target {
  readonly id: string;
  readonly name: string;
}

function possibleTargets(state: GameState, requirement: EventRequirement): readonly Target[] {
  const { currentDate } = state;
  switch (requirement) {
    case "available_employee":
      // Une seule absence par mois : la fiche de paie n'en retient qu'une par travailleur.
      return state.employees.filter(
        (employee) =>
          isAtWork(employee, currentDate) &&
          (employee.absence === null || yearMonthOf(employee.absence.until) < yearMonthOf(currentDate)),
      );
    case "vehicle":
      return state.assets.filter(({ kind }) => kind === "vehicle").map(({ id, label }) => ({ id, name: label }));
    case "pending_business_invoice":
      return state.invoices.flatMap((invoice) => {
        const customer = state.customers.find(({ id }) => id === invoice.customerId);
        const daysLeft = daysBetween(currentDate, invoice.dueOn);
        const isPending =
          invoice.status === "open" &&
          customer?.kind === "business" &&
          invoice.expectedPaymentOn !== null &&
          invoice.expectedPaymentOn > currentDate &&
          daysLeft >= 0 &&
          daysLeft <= PENDING_INVOICE_HORIZON_DAYS;
        return isPending ? [{ id: invoice.id, name: customer.name }] : [];
      });
  }
}

const isCoolingDown = (state: GameState, template: RandomEventTemplate): boolean =>
  state.events.some(
    (event) =>
      event.templateId === template.id && daysBetween(event.raisedOn, state.currentDate) < template.cooldownDays,
  );

/** Un jour ouvrable, au plus un aléa. */
export function rollRandomEvents(state: GameState, config: EngineConfig): GameState {
  const { law, sector } = config;
  if (!isBusinessDay(state.currentDate, law)) return state;

  const dice = createDice(state.rngState);
  for (const template of sector.events) {
    const probability =
      template.dailyProbability ?? law.compliance.onssInspectionMonthlyProbability.value / BUSINESS_DAYS_PER_MONTH;
    if (probability === 0 || dice.roll() >= probability || isCoolingDown(state, template)) continue;
    const target = template.requires === null ? null : dice.pick(possibleTargets(state, template.requires));
    if (target === undefined) continue;

    const severity = dice.roll();
    const rolled = { ...state, rngState: dice.state() };
    return template.kind === "social_inspection"
      ? inspectDimona(rolled, template, severity, config)
      : raiseTemplateEvent(rolled, template.id, target?.id ?? null, target?.name ?? "", config);
  }
  return { ...state, rngState: dice.state() };
}

/** Contrôle ONSS : sans irrégularité, simple visite ; sinon amende, cotisation et régularisation. */
export function inspectDimona(
  state: GameState,
  inspection: RandomEventTemplate,
  roll: number,
  config: EngineConfig,
): GameState {
  const { law, sector } = config;
  const { currentDate } = state;
  const { undeclaredEmployeeIds } = dimonaExposure(state.employees, currentDate, law);
  const violation = sector.events.find(({ kind }) => kind === "dimona_missing");
  if (undeclaredEmployeeIds.length === 0 || violation === undefined) {
    return raiseTemplateEvent(state, inspection.id, null, "", config);
  }

  // Au cube : la plupart des amendes restent proches du minimum légal, les plus lourdes sont rares.
  const sanction = dimonaSanction(state.employees, currentDate, roll ** 3, law);
  const dueOn = addDays(currentDate, FINE_DUE_DAYS);
  const names = state.employees.filter(({ id }) => undeclaredEmployeeIds.includes(id)).map(({ name }) => name);
  const fined = addLiability(state, "fine", "Amende Dimona", sanction.fine, dueOn);
  const charged = addLiability(
    fined,
    "social_security",
    "Cotisation ONSS travailleur non déclaré",
    sanction.solidarityContribution,
    dueOn,
  );
  const regularised: GameState = {
    ...charged,
    employees: charged.employees.map((employee) =>
      undeclaredEmployeeIds.includes(employee.id) ? { ...employee, dimonaFiledOn: currentDate } : employee,
    ),
  };
  return raiseTemplateEvent(regularised, violation.id, null, names.join(", "), config, sanction.total);
}

/** Action du joueur : répond à un événement qui attend une décision. */
export function resolveEvent(state: GameState, eventId: string, choiceId: string, config: EngineConfig): GameState {
  const event = state.events.find(({ id }) => id === eventId);
  const choice = event?.choices.find(({ id }) => id === choiceId);
  if (event === undefined || choice === undefined || event.chosenOptionId !== null) return state;
  const resolved: GameState = {
    ...state,
    events: state.events.map((existing) =>
      existing.id === eventId ? { ...existing, chosenOptionId: choiceId } : existing,
    ),
  };
  return refreshCashPosition(applyEffects(resolved, choice.effects, event.relatedEntityId, config));
}
