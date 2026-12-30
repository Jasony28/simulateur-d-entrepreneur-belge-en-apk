/**
 * Lecture des MP3 locaux. Sans fichier, `synth` fabrique le bruitage, et une sonnerie annonce le message écrit ;
 * une voix absente rend `false` et le jeu continue. Les réglages sont confiés à `onSettingsChange` pour être sauvegardés.
 */
import { sfxManifest, voiceManifest, type SfxId, type VoiceId } from "../data/audioManifest";
import type { Synth, ToneId } from "../platform/synth";
import type { AudioSettings } from "../types/game";

/** Partie de HTMLAudioElement utilisée ici ; remplaçable dans les tests. */
export interface AudioClip {
  volume: number;
  muted: boolean;
  onended: ((event: Event) => unknown) | null;
  play(): Promise<void>;
  pause(): void;
}

export interface AudioEngineOptions {
  readonly settings: AudioSettings;
  readonly onSettingsChange: (settings: AudioSettings) => void;
  readonly createClip?: (path: string) => AudioClip;
  readonly synth?: Synth;
  /** Prévient l'interface quand une voix démarre ou s'arrête. */
  readonly onVoiceChange?: (id: VoiceId | null) => void;
}

export interface AudioEngine {
  /** À brancher une fois au démarrage : le premier tap autorise le son. Renvoie la désinscription. */
  readonly unlockOnFirstTap: (target: EventTarget) => () => void;
  readonly playSfx: (id: SfxId) => Promise<boolean>;
  /** Son sans fichier MP3 prévu. */
  readonly playTone: (id: ToneId) => boolean;
  /** Coupe la voix en cours. Avant le premier tap, garde la dernière voix demandée pour plus tard. */
  readonly playVoice: (id: VoiceId) => Promise<boolean>;
  readonly stopVoice: () => void;
  readonly getPlayingVoice: () => VoiceId | null;
  readonly getSettings: () => AudioSettings;
  readonly updateSettings: (changes: Partial<AudioSettings>) => void;
}

const clampVolume = (volume: number): number => (Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1);

export function createAudioEngine(options: AudioEngineOptions): AudioEngine {
  const createClip = options.createClip ?? ((path: string): AudioClip => new Audio(`.${path}`));
  let settings = options.settings;
  let isUnlocked = false;
  let pendingVoice: VoiceId | null = null;
  let current: { readonly id: VoiceId; readonly clip: AudioClip } | null = null;

  /** Fichiers déjà cherchés en vain : inutile de réessayer à chaque clic. */
  const missing = new Set<string>();
  const playTone = (id: ToneId, volume = settings.sfxVolume): boolean =>
    isUnlocked && !settings.muted && (options.synth?.(id, clampVolume(volume)) ?? false);

  const start = async (clip: AudioClip, volume: number): Promise<boolean> => {
    clip.volume = clampVolume(volume);
    clip.muted = settings.muted;
    try {
      await clip.play();
      return true;
    } catch {
      return false;
    }
  };

  const stopVoice = (): void => {
    pendingVoice = null;
    if (current === null) return;
    current.clip.onended = null;
    current.clip.pause();
    current = null;
    options.onVoiceChange?.(null);
  };

  const playVoice = async (id: VoiceId): Promise<boolean> => {
    stopVoice();
    if (!isUnlocked) {
      pendingVoice = id;
      return false;
    }
    const { path } = voiceManifest[id];
    if (missing.has(path)) {
      playTone("ring", settings.voiceVolume);
      return false;
    }
    const clip = createClip(path);
    const release = (): void => {
      if (current?.clip !== clip) return;
      current = null;
      options.onVoiceChange?.(null);
    };
    clip.onended = release;
    // Réservé avant l'attente : une seconde demande coupe celle-ci, même pendant son chargement.
    current = { id, clip };
    const started = await start(clip, settings.voiceVolume);
    if (!started) {
      // Coupée par une autre demande, la voix n'est pas absente.
      if (current?.clip === clip) {
        missing.add(path);
        playTone("ring", settings.voiceVolume);
      }
      release();
    }
    else if (current?.clip === clip) options.onVoiceChange?.(id);
    return started;
  };

  return {
    unlockOnFirstTap: (target) => {
      const unlock = (): void => {
        target.removeEventListener("pointerdown", unlock);
        isUnlocked = true;
        if (pendingVoice !== null) void playVoice(pendingVoice);
      };
      target.addEventListener("pointerdown", unlock);
      return () => target.removeEventListener("pointerdown", unlock);
    },
    playSfx: async (id) => {
      if (!isUnlocked || settings.muted) return false;
      const { path } = sfxManifest[id];
      if (!missing.has(path) && (await start(createClip(path), settings.sfxVolume))) return true;
      missing.add(path);
      return playTone(id);
    },
    playTone: (id) => playTone(id),
    playVoice,
    stopVoice,
    getPlayingVoice: () => current?.id ?? null,
    getSettings: () => settings,
    updateSettings: (changes) => {
      const next = { ...settings, ...changes };
      settings = {
        ...next,
        voiceVolume: clampVolume(next.voiceVolume),
        sfxVolume: clampVolume(next.sfxVolume),
      };
      if (current !== null) {
        current.clip.volume = settings.voiceVolume;
        current.clip.muted = settings.muted;
      }
      options.onSettingsChange(settings);
    },
  };
}
