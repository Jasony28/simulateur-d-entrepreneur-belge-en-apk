import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";

export type HapticCue = "quote_signed" | "wire_in" | "overdraft_alert" | "error" | "tap";

const CUES: Readonly<Record<HapticCue, () => Promise<void>>> = {
  quote_signed: () => Haptics.notification({ type: NotificationType.Success }),
  wire_in: () => Haptics.impact({ style: ImpactStyle.Medium }),
  overdraft_alert: () => Haptics.notification({ type: NotificationType.Warning }),
  error: () => Haptics.notification({ type: NotificationType.Error }),
  tap: () => Haptics.impact({ style: ImpactStyle.Light }),
};

/** Retour tactile. Sans effet si le joueur l'a désactivé ou si l'appareil ne vibre pas. */
export async function vibrate(cue: HapticCue, isEnabled: boolean): Promise<void> {
  if (!isEnabled) return;
  try {
    await CUES[cue]();
  } catch {
    // Confort uniquement : un appareil sans vibreur ne doit rien bloquer.
  }
}
