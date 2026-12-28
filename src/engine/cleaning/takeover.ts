/** Reprise du personnel (CP 121) : quand on gagne un chantier déjà nettoyé par un autre, et quand on le perd. */
import type { Takeover, TakeoverCandidate } from "../../types/cleaning";
import type { Cents, ClientContract, GameState } from "../../types/game";
import { fullTimeMonthlyGross, noticeWeeks } from "../belgianPayroll";
import { addMonths, monthsBetween } from "../calendar";
import { customerName } from "../contracts";
import { raiseTemplateEvent } from "../eventTemplates";
import { applyRate, sumCents } from "../money";
import { currentStaff, marketGross, takeOverEmployee } from "../staffing";
import { buyOnCredit, changeReputation, raiseEvent, type EngineConfig } from "../state";
import { drawTraits } from "../team";
import { employerMultiplier } from "./costs";
import { contextOf, rollCleaning, updateCleaning, updateWorker, WEEKS_PER_MONTH } from "./core";
import { assignedStaff, workerWeek } from "./planning";

const TAKEOVER_EVENT = "staff_transfer";
const HOURS_PER_CANDIDATE = 90;
const REFUSAL_REPUTATION = -6;
/** Part minimale de la semaine passée sur le chantier pour suivre celui-ci chez le repreneur. */
const ATTACHED_SHARE = 0.5;

export const takeoverFor = (state: GameState, contractId: string | null): Takeover | undefined =>
  state.cleaning?.takeovers.find((takeover) => takeover.contractId === contractId);

/** Un chantier déjà en cours chez un concurrent : ses travailleurs suivent le contrat. */
export function offerTakeover(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const { jointCommittee, market } = config.sector;
  const category = jointCommittee.wageCategories[0];
  if (context === null || category === undefined) return state;
  const { takeover } = context.deep.settings;
  const usedNames = new Set(currentStaff(state).map(({ name }) => name));
  const [candidates, rolled] = rollCleaning(state, (dice) => {
    const count = Math.max(1, Math.round(contract.requiredHours / HOURS_PER_CANDIDATE));
    const fullTime = jointCommittee.weeklyHours * WEEKS_PER_MONTH;
    const share = Math.min(1, Math.max(jointCommittee.minimumPartTimeShare, contract.requiredHours / count / fullTime));
    return Array.from({ length: count }, (): TakeoverCandidate => {
      const name = dice.pick(market.workerNames.filter((item) => !usedNames.has(item))) ?? "Travailleur repris";
      usedNames.add(name);
      const months = dice.integer({ min: takeover.seniorityYears.min * 12, max: takeover.seniorityYears.max * 12 });
      return {
        name,
        wageCategoryCode: category.code,
        grossRate: Math.round(marketGross(category, jointCommittee) * state.wageIndexFactor * (1 + dice.between(takeover.wagePremium))),
        workShare: Math.round(share * 20) / 20,
        seniorityFrom: addMonths(state.currentDate, -months, 1),
        traits: drawTraits(dice),
      };
    });
  });
  const offered = updateCleaning(rolled, {
    takeovers: [...context.cleaning.takeovers, { contractId: contract.id, candidates }],
  });
  return raiseTemplateEvent(offered, TAKEOVER_EVENT, contract.id, customerName(state, contract.customerId), config);
}

interface CandidateCost {
  readonly candidate: TakeoverCandidate;
  readonly seniorityYears: number;
  readonly monthlyCost: Cents;
  readonly noticeWeeks: number;
  /** Coût d'une rupture immédiate aujourd'hui, ancienneté reprise comprise. */
  readonly dismissalCost: Cents;
}

export function candidateCosts(state: GameState, { candidates }: Takeover, config: EngineConfig): readonly CandidateCost[] {
  const { jointCommittee } = config.sector;
  return candidates.map((candidate) => {
    const months = monthsBetween(candidate.seniorityFrom, state.currentDate);
    const gross = applyRate(
      fullTimeMonthlyGross({ workerStatus: jointCommittee.workerStatus, grossRate: candidate.grossRate }, jointCommittee),
      candidate.workShare,
    );
    const weeks = noticeWeeks(months, config.law);
    const multiplier = employerMultiplier(config);
    return {
      candidate,
      seniorityYears: Math.floor(months / 12),
      monthlyCost: Math.round(gross * multiplier),
      noticeWeeks: weeks,
      dismissalCost: Math.round(((gross * weeks) / WEEKS_PER_MONTH) * multiplier),
    };
  });
}

/** Indemnité et frais si l'on refuse les personnes attachées au chantier. */
export function refusalCost(state: GameState, takeover: Takeover, config: EngineConfig): Cents {
  const months = contextOf(state, config)?.deep.settings.takeover.refusalMonths ?? 0;
  return Math.round(sumCents(candidateCosts(state, takeover, config).map(({ monthlyCost }) => monthlyCost)) * months);
}

const closeTakeover = (state: GameState, contractId: string): GameState =>
  updateCleaning(state, { takeovers: (state.cleaning?.takeovers ?? []).filter((takeover) => takeover.contractId !== contractId) });

/** Réponse du joueur. Refuser coûte une indemnité et du crédit auprès du client et des syndicats. */
export function answerTakeover(state: GameState, contractId: string | null, accept: "all" | "none", config: EngineConfig): GameState {
  const takeover = takeoverFor(state, contractId);
  if (takeover === undefined || contractId === null) return state;
  const closed = closeTakeover(state, contractId);
  if (accept === "none") {
    const refused = buyOnCredit(
      closed,
      { label: "Refus de reprise du personnel", net: refusalCost(state, takeover, config), hasVat: false, dueOn: state.currentDate },
      config.law,
    );
    return changeReputation(refused, REFUSAL_REPUTATION);
  }
  const employeeIds: string[] = [];
  const hired = takeover.candidates.reduce((current, candidate) => {
    const next = takeOverEmployee(current, candidate.wageCategoryCode, candidate.workShare, config);
    const employee = next === current ? undefined : next.employees.at(-1);
    if (employee === undefined) return current;
    employeeIds.push(employee.id);
    const { name, grossRate, traits, seniorityFrom } = candidate;
    const kept: GameState = {
      ...next,
      employees: next.employees.map((item) => (item.id === employee.id ? { ...item, name, grossRate, traits } : item)),
    };
    return updateWorker(kept, employee.id, { seniorityFrom, strain: 35 });
  }, closed);
  return {
    ...hired,
    contracts: hired.contracts.map((contract) =>
      contract.id === contractId ? { ...contract, assignedEmployeeIds: [...contract.assignedEmployeeIds, ...employeeIds] } : contract,
    ),
  };
}

/** Un gros contrat perdu : le repreneur engage les personnes attachées depuis assez longtemps au chantier. */
export function releaseStaff(state: GameState, contract: ClientContract, config: EngineConfig): GameState {
  const context = contextOf(state, config);
  const minimumHours = config.sector.mechanics.find((mechanic) => mechanic.kind === "staff_transfer")?.minimumMonthlyHours;
  if (context === null || minimumHours === undefined || contract.billing !== "monthly_recurring" || contract.requiredHours < minimumHours) return state;
  const months = config.law.cleaning.takeoverMinimumSeniorityMonths.value;
  if (monthsBetween(contract.startsOn, state.currentDate) < months) return state;
  const leaving = assignedStaff(state, contract).filter((employee) => {
    if (employee.endsOn !== null || monthsBetween(employee.startsOn, state.currentDate) < months) return false;
    const { availableHours } = workerWeek(state, employee, config);
    const people = Math.max(1, contract.assignedEmployeeIds.length);
    return contract.requiredHours / WEEKS_PER_MONTH / people >= availableHours * ATTACHED_SHARE;
  });
  if (leaving.length === 0) return state;
  const ids = new Set(leaving.map(({ id }) => id));
  const names = leaving.map(({ name }) => name).join(", ");
  return raiseEvent(
    {
      ...state,
      employees: state.employees.map((employee) => (ids.has(employee.id) ? { ...employee, endsOn: state.currentDate } : employee)),
      contracts: state.contracts.map((item) => ({ ...item, assignedEmployeeIds: item.assignedEmployeeIds.filter((id) => !ids.has(id)) })),
    },
    {
      kind: "sector_specific",
      severity: "warning",
      title: "Votre équipe change d'employeur",
      body: `${names} : le nouveau prestataire reprend le personnel du chantier, avec son ancienneté. Pas de préavis à payer, mais des bras en moins.`,
      relatedEntityId: contract.id,
    },
  );
}

