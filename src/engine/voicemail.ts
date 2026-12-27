import { voiceManifest, voicemailTriggers, type VoiceEntry, type VoiceId } from "../data/audioManifest";
import type { RandomEvent } from "../types/game";
import { daysBetween } from "./calendar";
import { voiceSpacing } from "./pacing";

export interface Voicemail {
  readonly voiceId: VoiceId;
  readonly entry: VoiceEntry;
}

/** Message vocal d'un événement ; null si l'événement n'en a pas ou s'il a déjà été entendu récemment. */
export function voicemailFor(event: RandomEvent, allEvents: readonly RandomEvent[]): Voicemail | null {
  const trigger = voicemailTriggers.find(({ id }) => id === event.voicemailTriggerId);
  if (trigger === undefined) return null;
  const spacing = trigger.isUrgent ? trigger.cooldownDays : voiceSpacing(trigger.cooldownDays, allEvents, event.raisedOn);
  const position = allEvents.indexOf(event);
  const isRepeat = allEvents.some(
    (other, index) =>
      index < position &&
      other.voicemailTriggerId === trigger.id &&
      daysBetween(other.raisedOn, event.raisedOn) < spacing,
  );
  const voiceId = trigger.audioIds[position % trigger.audioIds.length];
  return isRepeat || voiceId === undefined ? null : { voiceId, entry: voiceManifest[voiceId] };
}
