/** Aléas du secteur, contrôle ONSS et décisions du joueur. */
import type { Cents, Euros, EventRequirement, GameState, RandomEventTemplate } from "../types/game";
import { dimonaExposure, dimonaSanction } from "./belgianPayroll";
import { addDays, daysBetween, isBusinessDay, yearMonthOf } from "./calendar";
import { applyEffects, raiseTemplateEvent } from "./eventTemplates";
import { drivingTime, hasPermit, mechanicOf } from "./mechanics";
import { toCents } from "./money";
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
    if (isPrevented(state, template, config)) continue;
    const target = template.requires === null ? null : dice.pick(possibleTargets(state, template.requires));
    if (target === undefined) continue;

    const severity = dice.roll();
    const rolled = { ...state, rngState: dice.state() };
    return template.kind === "social_inspection"
      ? inspectCompany(rolled, template, severity, config)
      : raiseTemplateEvent(rolled, template.id, target?.id ?? null, target?.name ?? "", config);
  }
  return { ...state, rngState: dice.state() };
}

const isPrevented = (state: GameState, template: RandomEventTemplate, { sector }: EngineConfig): boolean =>
  sector.permits.some(({ id, preventsEventTemplateIds }) =>
    preventsEventTemplateIds.includes(template.id) && hasPermit(state, id),
  );

/** Vrai si un grand chantier est en cours : les présences doivent alors être enregistrées. */
export const needsPresenceRegistration = (state: GameState, { law, sector }: EngineConfig): boolean =>
  mechanicOf(sector, "presence_registration") !== undefined &&
  state.contracts.some(({ status, serviceTemplateId, netPrice }) => {
    const siteValue = sector.services.find(({ id }) => id === serviceTemplateId)?.siteValue ?? 0;
    const threshold = toCents(law.compliance.checkinatworkSiteThreshold.value);
    return status === "active" && Math.max(netPrice, toCents(siteValue)) >= threshold;
  });

const fineBetween = (min: Euros, max: Euros, roll: number): Cents => toCents(min + (max - min) * roll ** 3);

/** Un jour ouvrable avec dépassement toléré du temps de conduite, un contrôle routier est possible. */
export function checkDrivingTime(state: GameState, config: EngineConfig): GameState {
  const rule = mechanicOf(config.sector, "driving_time");
  const isDriving = state.contracts.some(({ status }) => status === "active");
  if (rule === undefined || !isDriving || !isBusinessDay(state.currentDate, config.law)) return state;
  if (!drivingTime(state, config)?.isExceeded) return state;
  const dice = createDice(state.rngState);
  const isChecked = dice.roll() < rule.checkProbability;
  const { tachographFineMin, tachographFineMax } = config.law.transport;
  const fine = fineBetween(tachographFineMin.value, tachographFineMax.value, dice.roll());
  const rolled = { ...state, rngState: dice.state() };
  if (!isChecked) return rolled;
  const fined = addLiability(rolled, "fine", "Amende tachygraphe", fine, addDays(state.currentDate, FINE_DUE_DAYS));
  return raiseTemplateEvent(fined, rule.eventTemplateId, null, "", config, fine);
}

/** Contrôle ONSS : simple visite, amende de présences, ou sanction et régularisation Dimona. */
export function inspectCompany(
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
    const presence = mechanicOf(sector, "presence_registration");
    const isUnregistered = needsPresenceRegistration(state, config) && !state.operations.policies.presenceRegistration;
    if (presence === undefined || !isUnregistered) return raiseTemplateEvent(state, inspection.id, null, "", config);
    const { presenceFineMin, presenceFineMax } = law.compliance;
    const fine = fineBetween(presenceFineMin.value, presenceFineMax.value, roll);
    const fined = addLiability(state, "fine", "Amende présences sur chantier", fine, addDays(currentDate, FINE_DUE_DAYS));
    return raiseTemplateEvent(fined, presence.eventTemplateId, null, "", config, fine);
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
