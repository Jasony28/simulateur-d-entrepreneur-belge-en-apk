/** Bruitages fabriqués par le téléphone : aucun fichier, aucun réseau. Un MP3 fourni reste prioritaire. */
import type { SfxId } from "../data/audioManifest";

export type ToneId = SfxId | "ring" | "level" | "win" | "lose";
export type Synth = (id: ToneId, volume: number) => boolean;

interface Note {
  /** Secondes après le début. */
  readonly at: number;
  readonly hertz: number;
  readonly length: number;
  readonly wave?: OscillatorType;
  readonly gain?: number;
}

const chime = (hertz: readonly number[], step: number, length: number): readonly Note[] =>
  hertz.map((value, index) => ({ at: index * step, hertz: value, length }));

const TONES: Readonly<Record<ToneId, readonly Note[]>> = {
  sfx_click: [{ at: 0, hertz: 720, length: 0.04, gain: 0.35 }],
  // Tiroir-caisse : deux notes vives, puis un écho.
  sfx_wire_in: [...chime([1319, 1976], 0.08, 0.3), { at: 0.16, hertz: 2637, length: 0.35, gain: 0.3 }],
  sfx_quote_signed: chime([523, 659, 784, 1047], 0.09, 0.32),
  sfx_bank_alert: [
    { at: 0, hertz: 311, length: 0.22, wave: "triangle" },
    { at: 0.2, hertz: 233, length: 0.45, wave: "triangle" },
  ],
  sfx_notification: chime([880, 1175], 0.12, 0.25),
  sfx_error: [{ at: 0, hertz: 175, length: 0.16, wave: "triangle", gain: 0.8 }],
  ring: [0, 0.09, 0.18, 0.45, 0.54, 0.63].map((at, index) => ({ at, hertz: index % 2 === 0 ? 988 : 1245, length: 0.09, gain: 0.6 })),
  level: chime([392, 523, 659, 784, 1047], 0.1, 0.4),
  win: [...chime([523, 659, 784, 1047, 1319], 0.12, 0.5), { at: 0.6, hertz: 784, length: 0.9, gain: 0.5 }, { at: 0.6, hertz: 1047, length: 0.9, gain: 0.5 }],
  lose: chime([392, 370, 349, 294], 0.2, 0.4),
};
const ATTACK = 0.008;
/** Un son pur paraît plus fort qu'un enregistrement. */
const HEADROOM = 0.22;

export function createSynth(): Synth {
  let context: AudioContext | null = null;
  return (id, volume) => {
    if (volume <= 0 || typeof AudioContext === "undefined") return false;
    try {
      context ??= new AudioContext();
      // Android suspend le son quand l'application passe en arrière-plan.
      if (context.state !== "running") void context.resume();
      const start = context.currentTime + 0.01;
      for (const { at, hertz, length, wave = "sine", gain = 1 } of TONES[id]) {
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        oscillator.type = wave;
        oscillator.frequency.value = hertz;
        envelope.gain.setValueAtTime(0.0001, start + at);
        envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * gain * HEADROOM), start + at + ATTACK);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
        oscillator.connect(envelope).connect(context.destination);
        oscillator.start(start + at);
        oscillator.stop(start + at + length + 0.02);
      }
      return true;
    } catch {
      return false;
    }
  };
}
