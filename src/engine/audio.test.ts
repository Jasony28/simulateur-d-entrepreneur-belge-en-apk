import { describe, expect, it } from "vitest";
import { sfxManifest, voiceManifest, voicemailTriggers } from "../data/audioManifest";
import type { AudioSettings } from "../types/game";
import { createAudioEngine, type AudioClip } from "./audio";

interface FakeClip extends AudioClip {
  readonly path: string;
  isPlaying: boolean;
}

function setup(isMissing = false, hasSynth = true) {
  const tones: string[] = [];
  const clips: FakeClip[] = [];
  const saved: AudioSettings[] = [];
  const tapTarget = new EventTarget();
  const audio = createAudioEngine({
    settings: { voiceVolume: 0.8, sfxVolume: 0.4, muted: false },
    onSettingsChange: (settings) => saved.push(settings),
    synth: (id, volume) => {
      if (hasSynth) tones.push(`${id} ${volume}`);
      return hasSynth;
    },
    createClip: (path) => {
      const clip: FakeClip = {
        path,
        isPlaying: false,
        volume: 1,
        muted: false,
        onended: null,
        play: async () => {
          if (isMissing) throw new Error("404");
          clip.isPlaying = true;
        },
        pause: () => {
          clip.isPlaying = false;
        },
      };
      clips.push(clip);
      return clip;
    },
  });
  audio.unlockOnFirstTap(tapTarget);
  return { audio, clips, saved, tones, tap: () => tapTarget.dispatchEvent(new Event("pointerdown")) };
}

describe("moteur audio", () => {
  it("fabrique le bruitage et la sonnerie quand le MP3 manque, sans rechercher deux fois le fichier", async () => {
    const { audio, clips, tones, tap } = setup(true);
    expect(await audio.playSfx("sfx_level")).toBe(false);
    tap();
    expect(await audio.playSfx("sfx_click")).toBe(true);
    expect(await audio.playSfx("sfx_click")).toBe(true);
    expect(await audio.playVoice("voice_worker_sick_01")).toBe(false);
    expect(await audio.playVoice("voice_worker_sick_01")).toBe(false);
    expect(tones).toEqual(["sfx_click 0.4", "sfx_click 0.4", "ring 0.8", "ring 0.8"]);
    expect(clips).toHaveLength(2);
    audio.updateSettings({ muted: true });
    expect(await audio.playSfx("sfx_click")).toBe(false);
    expect(await audio.playSfx("sfx_win")).toBe(false);
    expect(tones).toHaveLength(4);
  });

  it("attend le premier tap, puis joue la dernière voix demandée", async () => {
    const { audio, clips, tap } = setup();
    expect(await audio.playSfx("sfx_click")).toBe(false);
    await audio.playVoice("voice_worker_sick_01");
    await audio.playVoice("voice_onss_inspection_01");
    expect(clips).toHaveLength(0);
    tap();
    tap();
    expect(clips.map((clip) => clip.path)).toEqual(["/audio/voices/voice_onss_inspection_01.mp3"]);
  });

  it("ne superpose jamais deux voix, même demandées en même temps", async () => {
    const { audio, clips, tap } = setup();
    tap();
    await Promise.all([audio.playVoice("voice_worker_sick_01"), audio.playVoice("voice_worker_breakdown_01")]);
    expect(clips.map((clip) => clip.isPlaying)).toEqual([false, true]);
    expect(audio.getPlayingVoice()).toBe("voice_worker_breakdown_01");
    clips[1]?.onended?.(new Event("ended"));
    expect(audio.getPlayingVoice()).toBeNull();
  });

  it("reste silencieux si un MP3 manque et que l'appareil ne sait pas fabriquer de son", async () => {
    const { audio, tap } = setup(true, false);
    tap();
    expect(await audio.playSfx("sfx_error")).toBe(false);
    expect(await audio.playVoice("voice_worker_sick_01")).toBe(false);
    expect(audio.getPlayingVoice()).toBeNull();
  });

  it("sépare les volumes et transmet les réglages à sauvegarder", async () => {
    const { audio, clips, saved, tap } = setup();
    tap();
    await audio.playVoice("voice_worker_sick_01");
    await audio.playSfx("sfx_wire_in");
    expect(clips.map((clip) => clip.volume)).toEqual([0.8, 0.4]);
    audio.updateSettings({ voiceVolume: 3, muted: true });
    expect(clips[0]).toMatchObject({ volume: 1, muted: true });
    expect(saved).toEqual([{ voiceVolume: 1, sfxVolume: 0.4, muted: true }]);
    expect(await audio.playSfx("sfx_click")).toBe(false);
  });
});

describe("manifeste audio", () => {
  it("contient 15 voix et 9 effets, chacun au bon chemin", () => {
    expect(Object.keys(voiceManifest)).toHaveLength(15);
    expect(Object.keys(sfxManifest)).toHaveLength(9);
    for (const [id, entry] of Object.entries(voiceManifest)) {
      expect(entry.path).toBe(`/audio/voices/${id}.mp3`);
      expect(entry.transcript.length).toBeGreaterThan(0);
    }
    for (const [id, entry] of Object.entries(sfxManifest)) expect(entry.path).toBe(`/audio/sfx/${id}.mp3`);
  });

  it("donne un déclencheur à chaque voix, avec le bon appelant", () => {
    expect(voicemailTriggers.flatMap((t) => t.audioIds).sort()).toEqual(Object.keys(voiceManifest).sort());
    for (const trigger of voicemailTriggers) {
      for (const id of trigger.audioIds) expect(voiceManifest[id].callerRole).toBe(trigger.callerRole);
    }
  });
});
