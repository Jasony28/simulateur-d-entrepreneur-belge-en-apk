/** Sous-traitance d'une mission : prix, avancement et arrivée de la facture. */
import type { ClientContract, GameState, Subcontract } from "../types/game";
import { isBusinessDay } from "./calendar";
import { raiseTemplateEvent } from "./eventTemplates";
import { mechanicOf } from "./mechanics";
import { applyRate } from "./money";
import { createDice } from "./random";
import { recordExpense, type EngineConfig } from "./state";
import { replaceSubcontract, settleSubcontractor } from "./subcontractorPayment";

export const subcontractOf = (state: GameState, contractId: string): Subcontract | undefined =>
  state.operations.subcontracts.find((subcontract) => subcontract.contractId === contractId);

/** Prix demandé pour finir la mission ; null si elle ne peut pas être sous-traitée. */
export function subcontractPrice(state: GameState, contract: ClientContract, { sector }: EngineConfig): number | null {
  const rule = mechanicOf(sector, "subcontracting");
  const isOpen = contract.status === "planned" || contract.status === "active";
  if (rule === undefined || contract.billing === "monthly_recurring" || !isOpen) return null;
  if (subcontractOf(state, contract.id) !== undefined) return null;
  const remaining = 1 - contract.completedHours / contract.requiredHours;
  // Le client paie aussi des matériaux, que l'entreprise continue de fournir.
  const materialShare = sector.services.find(({ id }) => id === contract.serviceTemplateId)?.materialShare ?? 0;
  return Math.round(contract.netPrice * (1 - materialShare) * rule.priceShare * remaining);
}

/** Action du joueur : confie le reste d'une mission. Les dettes du sous-traitant se découvrent à la facture. */
export function hireSubcontractor(state: GameState, contractId: string, config: EngineConfig): GameState {
  const contract = state.contracts.find(({ id }) => id === contractId);
  const rule = mechanicOf(config.sector, "subcontracting");
  const netAmount = contract && subcontractPrice(state, contract, config);
  if (rule === undefined || netAmount === undefined || netAmount === null) return state;

  const dice = createDice(state.rngState);
  const name = dice.pick(rule.names) ?? "Sous-traitant";
  const isIndebted = dice.roll() < rule.debtProbability;
  const debt = (): number => (isIndebted ? applyRate(netAmount, dice.between({ min: 0.1, max: 0.9 })) : 0);
  const subcontract: Subcontract = {
    id: `subcontract-${state.nextId}`,
    contractId,
    name,
    netAmount,
    onssDebt: debt(),
    taxDebt: debt(),
    status: "working",
  };
  return {
    ...state,
    rngState: dice.state(),
    nextId: state.nextId + 1,
    operations: { ...state.operations, subcontracts: [...state.operations.subcontracts, subcontract] },
  };
}

/** Un jour ouvrable, les sous-traitants avancent sans prendre d'heures à l'équipe. */
export function performSubcontractWork(state: GameState, { law, sector }: EngineConfig): GameState {
  const rule = mechanicOf(sector, "subcontracting");
  if (rule === undefined || !isBusinessDay(state.currentDate, law)) return state;
  const workingIds = new Set(
    state.operations.subcontracts.filter(({ status }) => status === "working").map(({ contractId }) => contractId),
  );
  return {
    ...state,
    contracts: state.contracts.map((contract) =>
      workingIds.has(contract.id) && contract.startsOn <= state.currentDate
        ? {
            ...contract,
            status: "active",
            completedHours: Math.min(contract.requiredHours, contract.completedHours + rule.dailyHours),
          }
        : contract,
    ),
  };
}

/** Travail fini : la facture arrive. En cas de dettes connues, le joueur doit décider de la retenue. */
export function receiveSubcontractorInvoices(state: GameState, config: EngineConfig): GameState {
  const rule = mechanicOf(config.sector, "subcontracting");
  if (rule === undefined) return state;
  return state.operations.subcontracts
    .filter(({ status }) => status === "working")
    .reduce((current, subcontract) => {
      const contract = current.contracts.find(({ id }) => id === subcontract.contractId);
      const isRunning = contract?.status === "planned" || contract?.status === "active";
      if (contract !== undefined && isRunning && contract.completedHours < contract.requiredHours) return current;

      const expensed = recordExpense(current, subcontract.netAmount);
      if (subcontract.onssDebt + subcontract.taxDebt === 0) {
        return settleSubcontractor(expensed, subcontract.id, false, config);
      }
      const waiting = replaceSubcontract(expensed, { ...subcontract, status: "awaiting_decision" });
      return raiseTemplateEvent(
        waiting,
        rule.eventTemplateId,
        subcontract.id,
        subcontract.name,
        config,
        subcontract.netAmount,
      );
    }, state);
}
