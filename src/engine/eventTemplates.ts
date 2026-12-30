/** Transforme un modèle d'événement du secteur en événement de partie, avec ses effets. */
import type { Cents, Employee, EventEffect, GameState, IsoDate, LawFine, Rate } from "../types/game";
import { signCredit } from "./banking";
import { fullTimeMonthlyGross, resignationNoticeWeeks } from "./belgianPayroll";
import { vatOn } from "./belgianTax";
import { addDays, monthsBetween } from "./calendar";
import { applyCleaningEffect } from "./cleaning";
import { issueCreditNote } from "./collections";
import { addQualifiedOpportunity, cutContractPrice, invoiceExtraWork, serviceOf } from "./contracts";
import { negotiatePaymentPlan } from "./debts";
import { fineBetween } from "./events";
import { declareBankruptcy, openReorganisation } from "./insolvency";
import { addBoost, changeEnergy, changeRivalForm, endBoost, restOwner, updateLife } from "./life";
import { setPolicy, shockFuelPrice } from "./mechanics";
import { applyRate, sumCents, toCents } from "./money";
import { changeProject } from "./projects";
import { negotiateQuote } from "./quotes";
import { createDice } from "./random";
import { scaledCents } from "./scaling";
import { takeOverEmployee } from "./staffing";
import { changeMorale } from "./team";
import { addLiability, buyOnCredit, canPay, changeReputation, postToBank, raiseEvent, recordExpense, revenueWhere, type EngineConfig } from "./state";
import { settleSubcontractor } from "./subcontractorPayment";

const YEAR_IN_DAYS = 365;
const ADJUSTMENT_DUE_DAYS = 30;
const TARGET_PLACEHOLDER = "{cible}";
const RIVAL_PLACEHOLDER = "{rival}";
const FINE_DUE_DAYS = 30;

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
  const named = (text: string): string =>
    text.replaceAll(TARGET_PLACEHOLDER, targetName).replaceAll(RIVAL_PLACEHOLDER, state.life.rival.name);
  const raised = raiseEvent(state, {
    templateId: template.id,
    kind: template.kind,
    severity: template.severity,
    title: named(template.title),
    body: named(template.body),
    amount,
    relatedEntityId: targetId,
    choices: template.choices.map((choice) => ({ ...choice, label: named(choice.label) })),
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
        { label: effect.label, net: scaledCents(state, effect.amount, targetId, config), hasVat: effect.hasVat ?? true, dueOn: currentDate },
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
    case "energy":
      return changeEnergy(state, effect.delta);
    case "morale":
      return changeMorale(state, effect.delta, effect.scope === "team" ? null : (targetId ?? ""));
    case "boost":
      return addBoost(state, effect.boost, effect.rate, effect.days, effect.label);
    case "end_boost":
      return endBoost(state, effect.label);
    case "bonus_invoice":
      return targetId === null ? state : invoiceExtraWork(state, targetId, scaledCents(state, effect.amount, targetId, config), config);
    case "price_cut":
      return targetId === null ? state : cutContractPrice(state, targetId, effect.share).state;
    case "off_book_deal":
      return targetId === null ? state : takeOffBook(state, targetId, effect.share, effect.discount, config);
    case "padded_invoice": {
      const net = scaledCents(state, effect.amount, targetId, config);
      const bought = buyOnCredit(state, { label: effect.label, net, hasVat: true, dueOn: currentDate }, config.law);
      return hideCash(bought, net, applyRate(net, effect.returnedShare));
    }
    case "undeclared_cash": {
      const amount = scaledCents(state, effect.amount, targetId, config);
      return hideCash(state, amount, amount);
    }
    case "cash_withdrawal":
      return postToBank(state, "owner_draw", -scaledCents(state, effect.amount, targetId, config), effect.label);
    case "fraud_adjustment":
      return adjustFraud(state, config);
    case "undeclared_sanction":
      return sanctionUndeclaredWork(state, config);
    case "law_fine":
      return chargeLawFine(state, effect.fine, effect.label, config);
    case "qualified_opportunity":
      return addQualifiedOpportunity(state, config);
    case "rival_form":
      return changeRivalForm(state, effect.delta);
    case "recruit":
      return recruitExperienced(state, config);
    case "perk":
      return updateEmployee(state, targetId, (employee) => ({ ...employee, monthlyPerk: employee.monthlyPerk + toCents(effect.monthly) }));
    case "wage_advance":
      return advanceWage(state, targetId, effect.share, config);
    case "work_share":
      return updateEmployee(state, targetId, (employee) => {
        const minimum = Math.min(employee.workShare, config.sector.jointCommittee.minimumPartTimeShare);
        return { ...employee, workShare: Math.max(minimum, Math.round((employee.workShare + effect.delta) * 100) / 100) };
      });
    case "project_change":
      return targetId === null ? state : changeProject(state, targetId, effect);
    case "owner_rest":
      return restOwner(state, effect.days, effect.energy);
    default:
      return applyCleaningEffect(state, effect, targetId, config);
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

const hideCash = (state: GameState, concealed: Cents, cash: Cents): GameState =>
  updateLife(state, {
    concealed: state.life.concealed + concealed,
    personal: { ...state.life.personal, undeclaredCash: state.life.personal.undeclaredCash + cash },
  });

/** Une part du prix disparaît des livres ; ses fournitures, elles, restent à payer par l'entreprise. */
function takeOffBook(state: GameState, contractId: string, share: Rate, discount: Rate, config: EngineConfig): GameState {
  const contract = state.contracts.find(({ id }) => id === contractId);
  const { state: reduced, cut } = cutContractPrice(state, contractId, share);
  if (contract === undefined || cut === 0) return state;
  const materialShare = serviceOf(contract.serviceTemplateId, config)?.materialShare ?? 0;
  const supplied = buyOnCredit(
    reduced,
    { label: "Fournitures", net: applyRate(cut, materialShare), hasVat: true, dueOn: state.currentDate },
    config.law,
  );
  return hideCash(supplied, cut, applyRate(cut, 1 - discount));
}

/** TVA éludée sur tout ce qui a été caché, et amende pour fraude, non déductible. */
function adjustFraud(state: GameState, { law }: EngineConfig): GameState {
  const { concealed } = state.life;
  const vat = vatOn(concealed, "standard_21", law);
  const dueOn = addDays(state.currentDate, ADJUSTMENT_DUE_DAYS);
  const adjusted = recordExpense(addLiability(state, "vat", "TVA éludée", vat, dueOn), vat);
  const fined = addLiability(adjusted, "fine", "Amende TVA pour fraude", applyRate(vat, law.vat.fraudPenaltyRate.value), dueOn);
  return updateLife(fined, { concealed: 0 });
}

/** Même sanction que pour une Dimona oubliée, sans travailleur à régulariser. */
function sanctionUndeclaredWork(state: GameState, { law }: EngineConfig): GameState {
  const { dimonaFineMin, dimonaFineMax, dimonaSolidarityContribution } = law.compliance;
  const dice = createDice(state.rngState);
  const fine = fineBetween(dimonaFineMin.value, dimonaFineMax.value, dice.roll());
  const dueOn = addDays(state.currentDate, FINE_DUE_DAYS);
  const fined = addLiability({ ...state, rngState: dice.state() }, "fine", "Amende Dimona", fine, dueOn);
  const solidarity = toCents(dimonaSolidarityContribution.value);
  return recordExpense(
    addLiability(fined, "social_security", "Cotisation ONSS travailleur non déclaré", solidarity, dueOn),
    solidarity,
  );
}

function chargeLawFine(state: GameState, fine: LawFine, label: string, { law }: EngineConfig): GameState {
  const dice = createDice(state.rngState);
  const amount = fineBetween(law.compliance[`${fine}FineMin`].value, law.compliance[`${fine}FineMax`].value, dice.roll());
  return addLiability({ ...state, rngState: dice.state() }, "fine", label, amount, addDays(state.currentDate, FINE_DUE_DAYS));
}

/** Travailleur expérimenté venu d'ailleurs : temps plein, déclaré, barème de la deuxième catégorie si elle existe. */
function recruitExperienced(state: GameState, config: EngineConfig): GameState {
  const [basic, skilled = basic] = config.sector.jointCommittee.wageCategories;
  return skilled === undefined ? state : takeOverEmployee(state, skilled.code, 1, config);
}

/** Acompte versé aujourd'hui, retenu sur la paie de fin de mois. */
function advanceWage(state: GameState, employeeId: string | null, share: Rate, { sector }: EngineConfig): GameState {
  const employee = state.employees.find(({ id, endsOn }) => id === employeeId && endsOn === null);
  if (employee === undefined) return state;
  const amount = applyRate(fullTimeMonthlyGross(employee, sector.jointCommittee) * employee.workShare, share);
  if (!canPay(state, amount)) return state;
  const paid = postToBank(state, "wages", -amount, `Acompte sur salaire ${employee.name}`);
  return updateEmployee(paid, employee.id, (current) => ({ ...current, wageAdvance: current.wageAdvance + amount }));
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
    state.customers.find(({ id }) => id === state.contracts.find((contract) => contract.id === targetId)?.customerId)?.name,
  ];
  return named.find((name) => name !== undefined) ?? "";
}

const startSickness = (state: GameState, employeeId: string | null, from: IsoDate, until: IsoDate): GameState => ({
  ...state,
  employees: state.employees.map((employee) =>
    employee.id === employeeId ? { ...employee, absence: { kind: "sickness", from, until } } : employee,
  ),
});

