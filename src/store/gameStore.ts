/** Relie le moteur, la sauvegarde, le son et l'interface. Aucune règle de jeu ici. */
import { create } from "zustand";
import type { SfxId, VoiceId } from "../data/audioManifest";
import { acquireAsset } from "../engine/assets";
import { createAudioEngine, type AudioEngine } from "../engine/audio";
import { requestCredit, type CreditRequest } from "../engine/banking";
import { nextBusinessDay } from "../engine/calendar";
import { pursueInvoice } from "../engine/collections";
import { openForBusiness } from "../engine/contracts";
import { negotiatePaymentPlan } from "../engine/debts";
import { acceptCustomerOffer, declineOpportunity, sendQuote, type QuoteTerms } from "../engine/quotes";
import { resolveEvent } from "../engine/events";
import { advanceToNextEvent } from "../engine/fastForward";
import { buyLifestyle, injectSavings, payDividend } from "../engine/personal";
import { extendProtection, openReorganisation, proposePlan, type ReorganisationPlan } from "../engine/insolvency";
import { acquirePermit, setPolicy } from "../engine/mechanics";
import { createNewGame, type NewGameOptions } from "../engine/newGame";
import { advanceDays } from "../engine/simulation";
import { dismissEmployee, fileDimona, hireEmployee, type DismissalMode, type HireOptions } from "../engine/staffing";
import { setOwnerDraw, type EngineConfig } from "../engine/state";
import { createAutosave, createSaveFile, DEFAULT_SETTINGS, loadSave } from "../engine/storage";
import { hireSubcontractor } from "../engine/subcontracting";
import { voicemailFor } from "../engine/voicemail";
import { vibrate, type HapticCue } from "../platform/haptics";
import type { AppSettings, Asset, AudioSettings, Cents, GameState, Policies, VatTreatment } from "../types/game";
import { engineConfigFor } from "./engineConfig";
import { feedbackFor, eventsToShow, summarise, type PeriodSummary } from "./feedback";

export interface GameStore {
  readonly phase: "loading" | "launch" | "playing";
  readonly loadProblem: string | null;
  readonly settings: AppSettings;
  readonly game: GameState | null;
  /** Événements à montrer, dans l'ordre ; le premier est affiché. */
  readonly openEventIds: readonly string[];
  readonly playingVoice: VoiceId | null;
  readonly summary: PeriodSummary | null;
  readonly saveStatus: "idle" | "saved" | "failed";

  readonly start: () => Promise<void>;
  readonly newGame: (options: Omit<NewGameOptions, "seed" | "startDate">) => void;
  readonly resume: () => void;
  readonly leaveToLaunch: () => void;
  readonly resetGame: () => Promise<void>;
  readonly saveNow: () => Promise<void>;

  /** Exécute une action du moteur propre à un secteur. */
  readonly act: (action: (game: GameState, config: EngineConfig) => GameState) => void;
  readonly advance: (days: number) => void;
  readonly advanceToNextEvent: () => void;
  readonly buyLifestyle: (itemId: string) => void;
  readonly injectSavings: (amount: Cents) => void;
  readonly payDividend: (gross: Cents) => void;
  readonly sendQuote: (quoteId: string, terms: QuoteTerms) => void;
  readonly acceptCustomerOffer: (quoteId: string, vatTreatment: VatTreatment) => void;
  readonly declineOpportunity: (quoteId: string) => void;
  readonly hire: (options: HireOptions) => void;
  readonly fileDimona: (employeeId: string) => void;
  readonly dismiss: (employeeId: string, mode: DismissalMode) => void;
  readonly acquireAsset: (templateId: string, financing: Asset["financing"]) => void;
  readonly setOwnerDraw: (amount: Cents) => void;
  readonly setPolicy: (policy: keyof Policies, value: boolean) => void;
  readonly acquirePermit: (permitId: string) => void;
  readonly hireSubcontractor: (contractId: string) => void;
  readonly requestCredit: (request: CreditRequest) => void;
  readonly pursueInvoice: (invoiceId: string) => void;
  readonly negotiatePaymentPlan: (liabilityId: string, months: number) => void;
  readonly openReorganisation: () => void;
  readonly extendProtection: () => void;
  readonly proposePlan: (plan: ReorganisationPlan) => void;

  readonly openEvent: (eventId: string) => void;
  readonly closeEvent: () => void;
  readonly chooseOption: (eventId: string, choiceId: string) => void;
  readonly playVoice: (voiceId: VoiceId) => void;
  readonly stopVoice: () => void;

  readonly updateAudio: (changes: Partial<AudioSettings>) => void;
  readonly setHaptics: (enabled: boolean) => void;
  readonly setFastForwardDays: (days: number) => void;
  readonly testSfx: () => void;
}

export const useGameStore = create<GameStore>()((set, get) => {
  const autosave = createAutosave((error) => {
    console.error("Sauvegarde impossible", error);
    set({ saveStatus: "failed" });
  });

  const audio: AudioEngine = createAudioEngine({
    settings: DEFAULT_SETTINGS.audio,
    onSettingsChange: (audioSettings) => set({ settings: { ...get().settings, audio: audioSettings } }),
    onVoiceChange: (playingVoice) => set({ playingVoice }),
  });

  const cue = (sfx: SfxId, haptic: HapticCue): void => {
    void audio.playSfx(sfx);
    void vibrate(haptic, get().settings.hapticsEnabled);
  };

  const announceFirstEvent = (): void => {
    const { game, openEventIds } = get();
    const event = game?.events.find(({ id }) => id === openEventIds[0]);
    const voicemail = game && event ? voicemailFor(event, game.events) : null;
    if (voicemail === null) audio.stopVoice();
    else void audio.playVoice(voicemail.voiceId);
  };

  /** Applique une action du moteur, puis en tire les modales, sons et vibrations. */
  const apply = (action: (game: GameState, config: EngineConfig) => GameState, tapFeedback = false): void => {
    const { game, openEventIds } = get();
    const config = game && engineConfigFor(game.company.sectorId);
    if (game === null || config === null) return;
    const next = action(game, config);
    if (next === game) return cue("sfx_error", "error");

    const shown = eventsToShow(game, next).map(({ id }) => id);
    set({ game: next, openEventIds: [...openEventIds, ...shown] });
    const feedback = feedbackFor(game, next);
    if (feedback !== null) cue(feedback.sfx, feedback.haptic);
    else if (tapFeedback) cue("sfx_click", "tap");
    if (openEventIds.length === 0 && shown.length > 0) announceFirstEvent();
  };

  return {
    phase: "loading",
    loadProblem: null,
    settings: DEFAULT_SETTINGS,
    game: null,
    openEventIds: [],
    playingVoice: null,
    summary: null,
    saveStatus: "idle",

    start: async () => {
      audio.unlockOnFirstTap(window);
      const result = await loadSave().catch((error: unknown) => ({ status: "unreadable" as const, reason: String(error) }));
      if (result.status === "loaded") {
        const { settings, game } = result.save;
        set({ settings, game });
        audio.updateSettings(settings.audio);
      }
      set({ phase: "launch", loadProblem: result.status === "unreadable" ? result.reason : null });

      // Branché après le chargement : la partie enregistrée ne peut pas être écrasée par l'état vide.
      useGameStore.subscribe((state, previous) => {
        if (state.game !== previous.game || state.settings !== previous.settings) {
          autosave.schedule(createSaveFile(state.settings, state.game));
        }
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "hidden") return;
        audio.stopVoice();
        void autosave.flush();
      });
    },

    newGame: (options) => {
      const config = engineConfigFor(options.sectorId);
      if (config === null) return;
      const startDate = nextBusinessDay(config.law.meta.asOf, config.law);
      const created = createNewGame({ ...options, startDate, seed: Date.now() % 2 ** 32 }, config.law);
      set({ game: openForBusiness(created, config), phase: "playing", openEventIds: [], summary: null });
      cue("sfx_click", "tap");
    },
    resume: () => {
      if (get().game === null) return;
      set({ phase: "playing" });
      cue("sfx_click", "tap");
    },
    leaveToLaunch: () => set({ phase: "launch", openEventIds: [], summary: null }),
    resetGame: async () => {
      audio.stopVoice();
      set({ game: null, phase: "launch", openEventIds: [], summary: null });
      await autosave.flush();
    },
    saveNow: async () => {
      const { settings, game } = get();
      // Un échec d'écriture remplacera ce statut par « failed ».
      set({ saveStatus: "idle" });
      autosave.schedule(createSaveFile(settings, game));
      await autosave.flush();
      if (get().saveStatus === "idle") set({ saveStatus: "saved" });
    },

    act: (action) => apply(action, true),
    advance: (days) => {
      const before = get().game;
      apply((game, config) => advanceDays(game, days, config).state, true);
      const after = get().game;
      if (before !== null && after !== null && before !== after) set({ summary: summarise(before, after) });
    },
    advanceToNextEvent: () => {
      const before = get().game;
      let stop: PeriodSummary["stop"] = null;
      apply((game, config) => {
        const result = advanceToNextEvent(game, get().settings.fastForwardDays, config);
        stop = { reason: result.reason, label: result.label };
        return result.state;
      }, true);
      const after = get().game;
      if (before !== null && after !== null && before !== after) set({ summary: summarise(before, after, stop) });
    },
    buyLifestyle: (itemId) => apply((game) => buyLifestyle(game, itemId), true),
    injectSavings: (amount) => apply((game) => injectSavings(game, amount), true),
    payDividend: (gross) => apply((game, config) => payDividend(game, gross, config), true),
    sendQuote: (quoteId, terms) => apply((game, config) => sendQuote(game, quoteId, terms, config), true),
    acceptCustomerOffer: (quoteId, vatTreatment) =>
      apply((game, config) => acceptCustomerOffer(game, quoteId, config, vatTreatment)),
    declineOpportunity: (quoteId) => apply((game) => declineOpportunity(game, quoteId), true),
    hire: (options) => apply((game, config) => hireEmployee(game, options, config), true),
    fileDimona: (employeeId) => apply((game) => fileDimona(game, employeeId), true),
    dismiss: (employeeId, mode) => apply((game, config) => dismissEmployee(game, employeeId, mode, config), true),
    acquireAsset: (templateId, financing) =>
      apply((game, config) => acquireAsset(game, templateId, financing, config), true),
    setOwnerDraw: (amount) => apply((game) => setOwnerDraw(game, amount), true),
    setPolicy: (policy, value) => apply((game) => setPolicy(game, policy, value), true),
    acquirePermit: (permitId) => apply((game, config) => acquirePermit(game, permitId, config), true),
    hireSubcontractor: (contractId) => apply((game, config) => hireSubcontractor(game, contractId, config), true),
    requestCredit: (request) => apply((game, config) => requestCredit(game, request, config), true),
    pursueInvoice: (invoiceId) => apply((game, config) => pursueInvoice(game, invoiceId, config), true),
    negotiatePaymentPlan: (liabilityId, months) =>
      apply((game, config) => negotiatePaymentPlan(game, liabilityId, months, config), true),
    openReorganisation: () => apply(openReorganisation, true),
    extendProtection: () => apply(extendProtection, true),
    proposePlan: (plan) => apply((game, config) => proposePlan(game, plan, config), true),

    openEvent: (eventId) => {
      set({ openEventIds: [eventId] });
      announceFirstEvent();
    },
    closeEvent: () => {
      set({ openEventIds: get().openEventIds.slice(1) });
      announceFirstEvent();
    },
    chooseOption: (eventId, choiceId) => {
      apply((game, config) => resolveEvent(game, eventId, choiceId, config), true);
      set({ openEventIds: get().openEventIds.filter((id) => id !== eventId) });
      announceFirstEvent();
    },
    playVoice: (voiceId) => void audio.playVoice(voiceId),
    stopVoice: () => audio.stopVoice(),

    updateAudio: (changes) => audio.updateSettings(changes),
    setHaptics: (hapticsEnabled) => {
      set({ settings: { ...get().settings, hapticsEnabled } });
      void vibrate("tap", hapticsEnabled);
    },
    setFastForwardDays: (fastForwardDays) => {
      set({ settings: { ...get().settings, fastForwardDays } });
      cue("sfx_click", "tap");
    },
    testSfx: () => void audio.playSfx("sfx_notification"),
  };
});
