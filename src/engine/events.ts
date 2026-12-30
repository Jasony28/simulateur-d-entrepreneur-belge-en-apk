/** Aléas du secteur, contrôle ONSS et décisions du joueur. */
import { fittingValue } from "./fittings";
import type { Cents, Euros, EventKind, EventRequirement, GameState, RandomEventTemplate } from "../types/game";
import { dimonaExposure, dimonaSanction } from "./belgianPayroll";
import { cleaningTargets, isScheduleFined } from "./cleaning";
import { benefitRetention, strainSickness } from "./cleaning/workforce";
import { addDays, daysBetween, isBusinessDay, yearMonthOf } from "./calendar";
import { applyEffects, raiseTemplateEvent, scheduleEvent } from "./eventTemplates";
import { boostFactor } from "./life";
import { drivingTime, hasPermit, mechanicOf } from "./mechanics";
import { toCents } from "./money";
import { isHazardPostponed } from "./pacing";
import { createDice } from "./random";
import { isAtWork } from "./staffing";
import { departureRisk, errorFactor } from "./team";
import { addLiability, isReceivable, recordExpense, refreshCashPosition, type EngineConfig } from "./state";

const BUSINESS_DAYS_PER_MONTH = 21;
const FINE_DUE_DAYS = 30;
/** Après un travail non déclaré, l'inspection revient vérifier. */
const FOLLOW_UP_INSPECTION_DAYS = 75;
/** Mémoire du fisc : une erreur récente rend un contrôle plus sévère. */
const TAX_RECORD_DAYS = 365;
const HAPPY_MORALE = 55;
/** À partir de cette part du prix, une prestation dépend de ses fournisseurs. */
const SIGNIFICANT_MATERIAL_SHARE = 0.1;
/** Un retard annoncé concerne une facture qui arrive à échéance dans ces jours-ci. */
const PENDING_INVOICE_HORIZON_DAYS = 10;

export interface Target {
  readonly id: string;
  readonly name: string;
}

/** La condition est remplie, sans personne ni objet précis. */
const NO_TARGET: Target = { id: "", name: "" };

/** Éléments de la partie qui remplissent une condition. */
export function possibleTargets(
  state: GameState,
  requirement: EventRequirement,
  { law, sector }: EngineConfig,
): readonly Target[] {
  const { currentDate } = state;
  switch (requirement) {
    case "available_employee":
      // Une seule absence par mois : la fiche de paie n'en retient qu'une par travailleur.
      return state.employees.filter(
        (employee) =>
          isAtWork(employee, currentDate) &&
          employee.endsOn === null &&
          (employee.absence === null || yearMonthOf(employee.absence.until) < yearMonthOf(currentDate)),
      );
    case "vehicle":
      return state.assets
        .filter(({ kind, unavailableUntil }) => kind === "vehicle" && (unavailableUntil === null || unavailableUntil < currentDate))
        .map(({ id, label }) => ({ id, name: label }));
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
    case "open_invoice":
      return state.invoices.filter(isReceivable).flatMap(({ id, customerId }) => {
        const customer = state.customers.find((item) => item.id === customerId);
        return customer === undefined ? [] : [{ id, name: customer.name }];
      });
    case "material_purchases": {
      const isMaterialHeavy = (templateId: string): boolean =>
        (sector.services.find(({ id }) => id === templateId)?.materialShare ?? 0) >= SIGNIFICANT_MATERIAL_SHARE;
      const isExposed = state.contracts.some(
        ({ status, serviceTemplateId }) => status === "active" && isMaterialHeavy(serviceTemplateId),
      );
      return isExposed ? [NO_TARGET] : [];
    }
    case "two_employees": {
      const [first, second] = possibleTargets(state, "available_employee", { law, sector });
      return first === undefined || second === undefined ? [] : [{ id: first.id, name: `${first.name} et ${second.name}` }];
    }
    case "loyal_employee":
      return state.employees.filter(
        (employee) => isAtWork(employee, currentDate) && employee.traits.includes("loyal") && employee.morale >= HAPPY_MORALE,
      );
    case "running_mission":
    case "running_contract":
      return state.contracts
        .filter(({ status, billing }) => status === "active" && (billing === "one_off" || (requirement === "running_contract" && billing === "monthly_recurring")))
        .map(({ id, customerId }) => ({
          id,
          name: state.customers.find((customer) => customer.id === customerId)?.name ?? "Client",
        }));
    case "fuel":
      return state.operations.fuelPrice === null ? [] : [NO_TARGET];
    default:
      return cleaningTargets(state, requirement, { law, sector });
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
    const monthly =
      template.kind === "tax_inspection"
        ? law.compliance.taxInspectionMonthlyProbability.value
        : law.compliance.onssInspectionMonthlyProbability.value;
    const usual = template.dailyProbability ?? monthly / BUSINESS_DAYS_PER_MONTH;
    const probability = usual * riskFactor(state, template.kind, config);
    if (probability === 0 || dice.roll() >= probability || isCoolingDown(state, template)) continue;
    if (isPrevented(state, template, config) || isHazardPostponed(state, template.kind)) continue;
    const target = template.requires === null ? null : dice.pick(possibleTargets(state, template.requires, config));
    if (target === undefined) continue;

    const severity = dice.roll();
    const rolled = { ...state, rngState: dice.state() };
    // Une personne attachée à l'entreprise décline l'offre sans même en parler.
    const approached = template.kind === "employee_departure" && state.employees.find(({ id }) => id === target?.id);
    if (approached && severity >= departureRisk(approached) * benefitRetention(state, config)) return rolled;
    if (template.kind === "social_inspection") return inspectCompany(rolled, template, severity, config);
    const templateId = template.kind === "tax_inspection" && hasTaxRecord(state) ? TARGETED_TAX_INSPECTION : template.id;
    return raiseTemplateEvent(rolled, templateId, target?.id || null, target?.name ?? "", config);
  }
  return { ...state, rngState: dice.state() };
}

/** Les offres refusées par les fidèles sont compensées : le nombre moyen de départs ne change pas. */
const APPROACH_FACTOR = 1.25;

/** L'équipe motivée est moins absente ; la fatigue et les étourderies créent des litiges. */
function riskFactor(state: GameState, kind: EventKind, config: EngineConfig): number {
  switch (kind) {
    case "worker_sick":
      return boostFactor(state, "sickness") * strainSickness(state, config);
    case "vehicle_breakdown":
      return 1 + fittingValue(state, "breakdown");
    case "customer_dispute":
      return errorFactor(state);
    case "employee_departure":
      return APPROACH_FACTOR;
    default:
      return 1;
  }
}

const TARGETED_TAX_INSPECTION = "tax_inspection_targeted";

/** Erreur de TVA, montants dissimulés ou dette de TVA en retard : le contrôle suivant est plus sévère. */
export function hasTaxRecord({ events, liabilities, finances, currentDate, life }: GameState): boolean {
  const hadError = events.some(
    ({ kind, raisedOn }) => kind === "vat_error" && daysBetween(raisedOn, currentDate) < TAX_RECORD_DAYS,
  );
  const isLate = liabilities.some(
    ({ kind, status, noticeSentOn }) => kind === "vat" && (status === "overdue" || noticeSentOn !== null),
  );
  return hadError || isLate || life.concealed > 0 || finances.brokenPlans.includes("vat");
}

/** Suites de décisions passées, à la date prévue. Un nouveau contrôle ONSS est une vraie visite. */
export function raiseScheduledEvents(state: GameState, config: EngineConfig): GameState {
  const { scheduledEvents } = state.operations;
  const due = scheduledEvents.filter(({ dueOn }) => dueOn <= state.currentDate);
  if (due.length === 0) return state;
  const cleared: GameState = {
    ...state,
    operations: {
      ...state.operations,
      scheduledEvents: scheduledEvents.filter(({ dueOn }) => dueOn > state.currentDate),
    },
  };
  return due.reduce((current, { templateId, targetId, targetName }) => {
    const template = config.sector.events.find(({ id }) => id === templateId);
    if (template?.kind !== "social_inspection") {
      return raiseTemplateEvent(current, templateId, targetId, targetName, config);
    }
    const dice = createDice(current.rngState);
    const severity = dice.roll();
    return inspectCompany({ ...current, rngState: dice.state() }, template, severity, config);
  }, cleared);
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

export const fineBetween = (min: Euros, max: Euros, roll: number): Cents => toCents(min + (max - min) * roll ** 3);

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
    if (isScheduleFined(state, roll, config)) {
      const { scheduleFineMin, scheduleFineMax } = law.cleaning;
      const amount = fineBetween(scheduleFineMin.value, scheduleFineMax.value, roll);
      const charged = addLiability(state, "fine", "Amende horaires et pointage", amount, addDays(currentDate, FINE_DUE_DAYS));
      return raiseTemplateEvent(charged, "schedule_fine", null, "", config, amount);
    }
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
  const charged = recordExpense(
    addLiability(fined, "social_security", "Cotisation ONSS travailleur non déclaré", sanction.solidarityContribution, dueOn),
    sanction.solidarityContribution,
  );
  const regularised: GameState = {
    ...charged,
    employees: charged.employees.map((employee) =>
      undeclaredEmployeeIds.includes(employee.id) ? { ...employee, dimonaFiledOn: currentDate } : employee,
    ),
  };
  const watched = scheduleEvent(regularised, inspection.id, FOLLOW_UP_INSPECTION_DAYS, null);
  return raiseTemplateEvent(watched, violation.id, null, names.join(", "), config, sanction.total);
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
