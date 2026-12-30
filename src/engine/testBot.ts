/** Robot de test : joue une partie entière, pour vérifier les comptes et l'équilibre d'un secteur. */
import { belgianLaw as law } from "../data/laws";
import { sectors } from "../data/sectors";
import type { EventKind, GameState, LedgerEntry, LegalForm, Quote, SectorId } from "../types/game";
import { acquireAsset, missingAssets } from "./assets";
import { assessCredit, requestCredit } from "./banking";
import { pursueInvoice } from "./collections";
import { openForBusiness, openOpportunities, serviceOf, workload } from "./contracts";
import { depositsHeld } from "./cleaning/tenders";
import { resolveEvent } from "./events";
import { REORGANISATION_PLAN_ID } from "./debts";
import { frozenDebt, proposePlan } from "./insolvency";
import { acquirePermit, missingPermits } from "./mechanics";
import { sumCents, toCents } from "./money";
import { acceptCustomerOffer, sendQuote } from "./quotes";
import { buyLifestyle } from "./personal";
import { createNewGame } from "./newGame";
import { advanceDay } from "./simulation";
import { currentStaff, hireEmployee, isAtWork } from "./staffing";
import { grossAmount, isReceivable, type EngineConfig } from "./state";

export const configFor = (sectorId: SectorId): EngineConfig => ({ law, sector: sectors[sectorId] });

export interface StartOptions {
  readonly seed: number;
  readonly legalForm?: LegalForm;
}

export function startGame(sectorId: SectorId, { seed, legalForm = "sole_proprietor" }: StartOptions): GameState {
  const config = configFor(sectorId);
  const options = {
    companyName: "Test",
    legalForm,
    region: "wallonia" as const,
    sectorId,
    startDate: "2027-01-04",
    startingEquity: toCents(config.sector.startingCapital.recommended),
    seed,
  };
  return openForBusiness(createNewGame(options, law), config);
}

const STORY_KINDS: readonly EventKind[] = ["dilemma", "team_drama", "rival"];

/** Répond par le premier choix, le plus sage ; `isTempted` prend le dernier de chaque histoire, le plus risqué. */
export const answerEvents = (state: GameState, config: EngineConfig, isTempted = false): GameState =>
  state.events
    .filter((event) => event.choices.length > 0 && event.chosenOptionId === null)
    .reduce((current, { id, kind, choices }) => {
      const choice = isTempted && STORY_KINDS.includes(kind) ? choices.at(-1) : choices[0];
      return resolveEvent(current, id, choice?.id ?? "", config);
    }, state);

export interface BotOptions {
  readonly onDay?: (state: GameState) => void;
  /** Choix risqué dans chaque histoire. */
  readonly isTempted?: boolean;
  /** Action supplémentaire du joueur, chaque matin. */
  readonly act?: (state: GameState) => GameState;
}

const MAX_STAFF = 6;
/** Un salaire et ses cotisations se paient bien avant la première facture. */
const CASH_TO_HIRE = 1_200_000;
const CREDIT_LINE = 1_000_000;
const REORGANISATION_PLAN = { repaymentShare: 0.7, years: 3 };
/** Le robot prudent prend alors le vendredi de repos gratuit. */
const TIRED_ENERGY = 50;
const CASH_TO_INVEST = 800_000;

/** Relance les clients en retard, garde une ligne de crédit et dépose un plan en cas de PRJ. */
function manageMoney(state: GameState, config: EngineConfig): GameState {
  let next = state;
  for (const { id, status } of state.invoices) if (status === "overdue") next = pursueInvoice(next, id, config);
  next = proposePlan(next, REORGANISATION_PLAN, config);
  const request = { product: "credit_line", amount: CREDIT_LINE, months: 0, assetTemplateId: null } as const;
  return assessCredit(next, request).isApproved ? requestCredit(next, request, config) : next;
}

/** Joueur prudent : un devis à la fois, petite équipe, pas de croissance sans trésorerie. */
export function playBot(
  initial: GameState,
  until: string,
  config: EngineConfig,
  { onDay = () => undefined, isTempted = false, act = (state) => state }: BotOptions = {},
): GameState {
  const { jointCommittee } = config.sector;
  const workShare = jointCommittee.minimumPartTimeShare <= 0.5 && jointCommittee.code === "121" ? 0.5 : 1;
  const wageCategoryCode = jointCommittee.wageCategories[0]?.code ?? "";
  let state = initial;
  while (state.currentDate < until) {
    state = act(answerEvents(state, config, isTempted));
    if (state.company.status === "bankrupt") return state;
    state = manageMoney(state, config);
    if (state.life.energy < TIRED_ENERGY) state = buyLifestyle(state, "day_off");
    const { weeklyCapacityHours, weeklyCommittedHours: current, peakWeeklyHours, fleet } = workload(state, config);
    const weeklyCommittedHours = Math.max(current, peakWeeklyHours);
    const isVehicleFull = (quote: Quote): boolean => {
      const needed = serviceOf(quote.serviceTemplateId, config)?.requiredAssetTemplateIds ?? [];
      return fleet.some((load) => needed.includes(load.assetTemplateId) && load.weeklyCommittedHours > load.weeklyCapacityHours * 0.7);
    };
    const opportunities = openOpportunities(state);
    const drafts = opportunities.filter(({ status }) => status === "draft");
    const isWaiting = opportunities.some(({ status }) => status === "sent");

    if (state.finances.availableCash > CASH_TO_INVEST) {
      const service = drafts.map((quote) => serviceOf(quote.serviceTemplateId, config)).find((item) => item);
      for (const { id } of service ? missingPermits(state, service, config) : []) state = acquirePermit(state, id, config);
      for (const { id } of service ? missingAssets(state, service, config) : []) {
        state = acquireAsset(state, id, "leased", config);
      }
    }
    if (!isWaiting && weeklyCommittedHours < weeklyCapacityHours * 0.85) {
      for (const draft of drafts) {
        if (isVehicleFull(draft)) continue;
        const next = sendQuote(state, draft.id, draft, config);
        if (next === state) continue;
        state = next;
        break;
      }
    }
    const isBusy = weeklyCommittedHours > weeklyCapacityHours * 0.8;
    // On n'engage que face à une équipe complète : un jour de pluie, ou avant l'arrivée du dernier engagé,
    // la capacité du jour sous-estime l'équipe et le robot engagerait sans fin.
    const isTeamComplete = currentStaff(state).every((employee) => isAtWork(employee, state.currentDate));
    if (isBusy && isTeamComplete && state.employees.length < MAX_STAFF && state.finances.availableCash > CASH_TO_HIRE) {
      const vehicles = config.sector.assets.filter(({ kind, allowsSeveral }) => kind === "vehicle" && allowsSeveral);
      const cheapest = vehicles[0];
      if (cheapest !== undefined) state = acquireAsset(state, cheapest.id, "leased", config);
      state = hireEmployee(state, { wageCategoryCode, workShare, fileDimona: true }, config);
    }
    state = advanceDay(state, config);
    onDay(state);
  }
  return state;
}

/** Écart entre la valeur réelle de l'entreprise et celle qu'expliquent ses résultats ; 0 si les comptes sont justes. */
export function accountingGap(
  initial: GameState,
  until: string,
  config: EngineConfig,
  options: Omit<BotOptions, "onDay"> = {},
): { gap: number; state: GameState } {
  // Les écritures anciennes sont archivées : on les relève au fil des jours.
  const draws = new Set<LedgerEntry>();
  const fines = new Map<string, number>();
  let frozen = 0;
  let forgiven = 0;
  const onDay = (day: GameState): void => {
    for (const entry of day.ledger) if (entry.category === "owner_draw") draws.add(entry);
    // Un plan de PRJ efface une part des dettes sans passer par le résultat.
    if (day.company.judicialReorganisation?.planApprovedOn === day.currentDate) {
      const planned = day.liabilities.filter(({ planId }) => planId === REORGANISATION_PLAN_ID);
      forgiven = frozen - sumCents(planned.map(({ amount }) => amount));
    }
    frozen = frozenDebt(day);
    // Une amende n'est pas déductible : elle réduit la valeur sans passer par le résultat.
    for (const { id, kind, amount } of day.liabilities) if (kind === "fine") fines.set(id, amount);
  };
  const state = playBot(initial, until, config, { ...options, onDay });
  const { finances } = state;
  const receivables = sumCents(state.invoices.filter(isReceivable).map(grossAmount));
  const bookValue = sumCents(state.assets.map((asset) => (asset.financing === "owned" ? asset.bookValue : 0)));
  const unpaid = sumCents(state.liabilities.filter(({ status }) => status !== "paid").map(({ amount }) => amount));
  const accrued = sumCents(Object.values(finances.accruals)) - 2 * finances.accruals.deductibleVat;
  const profits = sumCents(state.monthlyMetrics.map(({ operatingResult }) => operatingResult));
  // En cours d'année, l'impôt provisionné compte déjà.
  const taxes = sumCents(finances.closedFiscalYears.map(({ incomeTax }) => incomeTax)) + finances.accruals.incomeTax;
  const borrowed = sumCents(state.loans.map(({ outstanding }) => outstanding));
  const actual = finances.bankBalance + receivables + bookValue + depositsHeld(state) - unpaid - accrued - borrowed;
  const { grossDividends, injected } = state.life.personal;
  const equity = initial.company.startingEquity + injected - grossDividends;
  const explained = equity + profits - taxes + sumCents([...draws].map(({ amount }) => amount)) + forgiven - sumCents([...fines.values()]);
  return { gap: actual - explained, state };
}

const CARELESS_HIRES = 4;

/** Joueur imprudent : équipe et matériel complets dès le premier jour, prix du client acceptés, aucun rappel. */
export function playCareless(initial: GameState, until: string, config: EngineConfig): GameState {
  const { jointCommittee, assets } = config.sector;
  const wageCategoryCode = jointCommittee.wageCategories[0]?.code ?? "";
  let state = assets.reduce((current, { id }) => acquireAsset(current, id, "leased", config), initial);
  for (let count = 0; count < CARELESS_HIRES; count += 1) {
    state = hireEmployee(state, { wageCategoryCode, workShare: 1, fileDimona: true }, config);
  }
  while (state.currentDate < until && state.company.status !== "bankrupt") {
    state = answerEvents(state, config, true);
    const { weeklyCapacityHours, weeklyCommittedHours } = workload(state, config);
    const draft = openOpportunities(state).find(({ status }) => status === "draft");
    if (draft !== undefined && weeklyCommittedHours < weeklyCapacityHours) {
      state = acceptCustomerOffer(state, draft.id, config);
    }
    state = advanceDay(state, config);
  }
  return state;
}
