/** Robot de test : joue une partie entière, pour vérifier les comptes et l'équilibre d'un secteur. */
import { belgianLaw as law } from "../data/laws";
import { sectors } from "../data/sectors";
import type { GameState, LegalForm, Quote, SectorId } from "../types/game";
import { acquireAsset, missingAssets } from "./assets";
import { openForBusiness, openOpportunities, sendQuote, serviceOf, workload } from "./contracts";
import { resolveEvent } from "./events";
import { acquirePermit, missingPermits } from "./mechanics";
import { sumCents, toCents } from "./money";
import { createNewGame } from "./newGame";
import { advanceDay } from "./simulation";
import { hireEmployee } from "./staffing";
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

export const answerEvents = (state: GameState, config: EngineConfig): GameState =>
  state.events
    .filter((event) => event.choices.length > 0 && event.chosenOptionId === null)
    .reduce((current, event) => resolveEvent(current, event.id, event.choices[0]?.id ?? "", config), state);

const MAX_STAFF = 6;
const CASH_TO_HIRE = 600_000;
const CASH_TO_INVEST = 800_000;

/** Joueur prudent : un devis à la fois, petite équipe, pas de croissance sans trésorerie. */
export function playBot(
  initial: GameState,
  until: string,
  config: EngineConfig,
  onDay: (state: GameState) => void = () => undefined,
): GameState {
  const { jointCommittee } = config.sector;
  const workShare = jointCommittee.minimumPartTimeShare <= 0.5 && jointCommittee.code === "121" ? 0.5 : 1;
  const wageCategoryCode = jointCommittee.wageCategories[0]?.code ?? "";
  let state = initial;
  while (state.currentDate < until) {
    state = answerEvents(state, config);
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
    if (isBusy && state.employees.length < MAX_STAFF && state.finances.availableCash > CASH_TO_HIRE) {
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
export function accountingGap(initial: GameState, until: string, config: EngineConfig): { gap: number; state: GameState } {
  // Les écritures anciennes sont archivées : on les relève au fil des jours.
  let drawn = 0;
  const fines = new Map<string, number>();
  const state = playBot(initial, until, config, (day) => {
    for (const { date, category, amount } of day.ledger) {
      if (date === day.currentDate && category === "owner_draw") drawn += amount;
    }
    // Une amende n'est pas déductible : elle réduit la valeur sans passer par le résultat.
    for (const { id, kind, amount } of day.liabilities) if (kind === "fine") fines.set(id, amount);
  });
  const { finances } = state;
  const receivables = sumCents(state.invoices.filter(isReceivable).map(grossAmount));
  const bookValue = sumCents(state.assets.map((asset) => (asset.financing === "owned" ? asset.bookValue : 0)));
  const unpaid = sumCents(state.liabilities.filter(({ status }) => status !== "paid").map(({ amount }) => amount));
  const accrued = sumCents(Object.values(finances.accruals)) - 2 * finances.accruals.deductibleVat;
  const profits = sumCents(state.monthlyMetrics.map(({ operatingResult }) => operatingResult));
  const taxes = sumCents(finances.closedFiscalYears.map(({ incomeTax }) => incomeTax));
  const actual = finances.bankBalance + receivables + bookValue - unpaid - accrued;
  const explained = initial.company.startingEquity + profits - taxes + drawn - sumCents([...fines.values()]);
  return { gap: actual - explained, state };
}
