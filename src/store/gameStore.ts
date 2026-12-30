/** Relie le moteur, la sauvegarde, le son et l'interface. Aucune règle de jeu ici. */
import { create } from "zustand";
import type { SfxId, VoiceId } from "../data/audioManifest";
import { acquireAsset } from "../engine/assets";
import { createAudioEngine, type AudioEngine } from "../engine/audio";
import { requestCredit, type CreditRequest } from "../engine/banking";
import { daysBetween, nextBusinessDay } from "../engine/calendar";
import { refillGoals } from "../engine/career";
import { pursueInvoice } from "../engine/collections";
import { challengeOf, startChallenge } from "../engine/challenges";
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
import { decodeGame } from "../engine/saveCode";
import { setOwnerDraw, type EngineConfig } from "../engine/state";
import { createAutosave, createSaveFile, DEFAULT_SETTINGS, loadSave } from "../engine/storage";
import { hireSubcontractor } from "../engine/subcontracting";
import { voicemailFor } from "../engine/voicemail";
import { createSynth } from "../platform/synth";
import { vibrate, type HapticCue } from "../platform/haptics";
import type { AppSettings, Asset, AudioSettings, Cents, GameState, IsoDate, Policies, VatTreatment } from "../types/game";
import { engineConfigFor } from "./engineConfig";
import { feedbackFor, eventsToShow, summarise, type PeriodSummary } from "./feedback";

export type TabId = "dashboard" | "contracts" | "team" | "bank" | "settings";

interface GameStore {
  readonly phase: "loading" | "launch" | "playing";
  readonly loadProblem: string | null;
  readonly settings: AppSettings;
  readonly game: GameState | null;
  readonly tab: TabId;
  /** Temps en train de passer ; null à l'arrêt. */
  readonly passage: { readonly from: IsoDate; readonly duration: number } | null;
  /** Panneaux de progression à montrer, après les événements. */
  readonly prompts: readonly ("bulletin" | "year" | "talent" | "challenge")[];
  /** Événements à montrer, dans l'ordre ; le premier est affiché. */
  readonly openEventIds: readonly string[];
  readonly playingVoice: VoiceId | null;
  readonly summary: PeriodSummary | null;
  readonly saveStatus: "idle" | "saved" | "failed";

  readonly start: () => Promise<void>;
  readonly newGame: (options: Omit<NewGameOptions, "seed" | "startDate">) => void;
  readonly startChallenge: (challengeId: string) => void;
  /** Remplace la partie par celle du code ; faux si le code est inutilisable. */
  readonly importGame: (code: string) => Promise<boolean>;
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

  /** Montre un écran ; Retour ramène à l'accueil. */
  readonly setTab: (tab: TabId) => void;
  readonly openTalents: () => void;
  readonly closePrompt: () => void;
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

/** Durée de l'animation du temps, en millisecondes. */
const PASSAGE_MS = { base: 350, perDay: 45, max: 1300 };

export const useGameStore = create<GameStore>()((set, get) => {
  let passageTimer: ReturnType<typeof setTimeout> | undefined;
  const autosave = createAutosave((error) => {
    console.error("Sauvegarde impossible", error);
    set({ saveStatus: "failed" });
  });

  const audio: AudioEngine = createAudioEngine({
    synth: createSynth(),
    settings: DEFAULT_SETTINGS.audio,
    onSettingsChange: (audioSettings) => set({ settings: { ...get().settings, audio: audioSettings } }),
    onVoiceChange: (playingVoice) => set({ playingVoice }),
  });

  const cue = (sfx: SfxId, haptic: HapticCue): void => {
    void audio.playSfx(sfx);
    void vibrate(haptic, get().settings.hapticsEnabled);
  };

  /** Un seul son par moment : la fin d'un défi, puis le niveau, puis le reste. */
  const announceChange = (before: GameState, after: GameState): boolean => {
    const result = after.progress.challenge?.result ?? null;
    if (result !== null && before.progress.challenge?.result === null) {
      void audio.playSfx(result.stars > 0 ? "sfx_win" : "sfx_lose");
      void vibrate(result.stars > 0 ? "quote_signed" : "error", get().settings.hapticsEnabled);
      return true;
    }
    const feedback = feedbackFor(before, after);
    if (after.progress.level > before.progress.level && feedback?.sfx !== "sfx_bank_alert") {
      void audio.playSfx("sfx_level");
      void vibrate("quote_signed", get().settings.hapticsEnabled);
      return true;
    }
    if (feedback !== null) cue(feedback.sfx, feedback.haptic);
    return feedback !== null;
  };

  /** Ouvre une partie toute neuve ou reprise d'un code. */
  const enter = (game: GameState): void => {
    endPassage();
    set({ game, phase: "playing", tab: "dashboard", openEventIds: [], summary: null, loadProblem: null });
    cue("sfx_click", "tap");
  };

  const announceFirstEvent = (): void => {
    const { game, openEventIds } = get();
    const event = game?.events.find(({ id }) => id === openEventIds[0]);
    const voicemail = game && event ? voicemailFor(event, game.events) : null;
    if (voicemail === null) audio.stopVoice();
    else void audio.playVoice(voicemail.voiceId);
  };

  /** Applique une action du moteur, puis en tire les modales, sons et vibrations. Pendant que le temps passe, ils attendent. */
  const apply = (action: (game: GameState, config: EngineConfig) => GameState, tapFeedback = false): void => {
    const { game, openEventIds } = get();
    const config = game && engineConfigFor(game.company.sectorId);
    if (game === null || config === null) return;
    const next = action(game, config);
    if (next === game) return cue("sfx_error", "error");

    const shown = eventsToShow(game, next).map(({ id }) => id);
    set({ game: next, openEventIds: [...openEventIds, ...shown] });
    if (next.progress.bulletin !== game.progress.bulletin) {
      const isYearEnd = next.progress.bulletin?.month.endsWith("-12") === true;
      set({ prompts: [...get().prompts, "bulletin", ...(isYearEnd ? (["year"] as const) : [])] });
    }
    // Un seul panneau, même après plusieurs niveaux : il propose les talents l'un après l'autre.
    if (next.progress.level > game.progress.level && !get().prompts.includes("talent")) set({ prompts: [...get().prompts, "talent"] });
    const run = next.progress.challenge;
    if (run?.result != null && game.progress.challenge?.result === null) {
      const { settings } = get();
      const stars = Math.max(run.result.stars, settings.challengeStars[run.id] ?? 0);
      set({ prompts: ["challenge", ...get().prompts], settings: { ...settings, challengeStars: { ...settings.challengeStars, [run.id]: stars } } });
    }
    if (get().passage !== null) return;
    if (!announceChange(game, next) && tapFeedback) cue("sfx_click", "tap");
    if (openEventIds.length === 0 && shown.length > 0) announceFirstEvent();
  };

  /** Laisse passer le temps : l'état change aussitôt, les annonces attendent la fin de l'animation. */
  const letTimePass = (action: (game: GameState, config: EngineConfig) => GameState, stopOf: () => PeriodSummary["stop"]): void => {
    const before = get().game;
    if (before === null || get().passage !== null) return;
    set({ passage: { from: before.currentDate, duration: 0 }, summary: null });
    apply(action);
    const after = get().game;
    if (after === null || after === before) return set({ passage: null });
    const days = daysBetween(before.currentDate, after.currentDate);
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = isStill ? 0 : Math.min(PASSAGE_MS.max, PASSAGE_MS.base + days * PASSAGE_MS.perDay);
    set({ passage: { from: before.currentDate, duration }, summary: summarise(before, after, stopOf()) });
    void vibrate("tap", get().settings.hapticsEnabled);
    passageTimer = setTimeout(() => {
      set({ passage: null });
      announceChange(before, after);
      if (get().openEventIds.length > 0) announceFirstEvent();
    }, duration);
  };
  const endPassage = (): void => {
    clearTimeout(passageTimer);
    set({ passage: null, prompts: [] });
  };

  return {
    phase: "loading",
    tab: "dashboard",
    passage: null,
    prompts: [],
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
      enter(refillGoals(openForBusiness(created, config), config));
    },
    startChallenge: (challengeId) => {
      const challenge = challengeOf(challengeId);
      const config = challenge === undefined ? null : engineConfigFor(challenge.sectorId);
      if (challenge === undefined || config === null) return;
      const startDate = nextBusinessDay(config.law.meta.asOf, config.law);
      enter(refillGoals(startChallenge(challenge, startDate, Date.now() % 2 ** 32, config), config));
    },
    importGame: async (code) => {
      try {
        const game = await decodeGame(code, get().settings);
        if (engineConfigFor(game.company.sectorId) === null) return false;
        enter(game);
        return true;
      } catch {
        return false;
      }
    },
    resume: () => {
      if (get().game === null) return;
      set({ phase: "playing" });
      cue("sfx_click", "tap");
    },
    leaveToLaunch: () => {
      endPassage();
      set({ phase: "launch", tab: "dashboard", openEventIds: [], summary: null });
    },
    resetGame: async () => {
      audio.stopVoice();
      endPassage();
      set({ game: null, tab: "dashboard", phase: "launch", openEventIds: [], summary: null });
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
    advance: (days) => letTimePass((game, config) => advanceDays(game, days, config).state, () => null),
    advanceToNextEvent: () => {
      let stop: PeriodSummary["stop"] = null;
      letTimePass(
        (game, config) => {
          const result = advanceToNextEvent(game, get().settings.fastForwardDays, config);
          stop = { reason: result.reason, label: result.label };
          return result.state;
        },
        () => stop,
      );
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

    setTab: (tab) => set({ tab }),
    openTalents: () => set({ prompts: ["talent"] }),
    closePrompt: () => set({ prompts: get().prompts.slice(1) }),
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
