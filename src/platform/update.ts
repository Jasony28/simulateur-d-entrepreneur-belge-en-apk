/** Mise à jour depuis le jeu : lit la version publiée sur GitHub, télécharge les fichiers du jeu et les active. */
import { App } from "@capacitor/app";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

const RELEASE = "https://github.com/Jasony28/simulateur-d-entrepreneur-belge-en-apk/releases/download/apk";
export const APK_URL = `${RELEASE}/app-debug.apk`;
const TIMEOUT_MS = 10_000;

/** Description publiée par scripts/prepare-update.mjs. */
export interface PublishedVersion {
  readonly version: string;
  /** Version minimale de l'APK installé : en dessous, il faut réinstaller. */
  readonly minimumApp: string;
  /** Empreinte SHA-256 de jeu.zip. */
  readonly checksum: string;
  readonly size: number;
  readonly notes: readonly string[];
}

export interface AvailableUpdate extends PublishedVersion {
  /** `game` : installable depuis le jeu ; `apk` : la partie Android a changé, il faut le nouvel APK. */
  readonly kind: "game" | "apk";
}

const VERSION = /^\d+\.\d+\.\d+$/;

export function isNewer(candidate: string, current: string): boolean {
  const [a, b] = [candidate, current].map((version) => version.split(".").map(Number)) as [number[], number[]];
  const index = a.findIndex((part, position) => part !== (b[position] ?? 0));
  return index >= 0 && (a[index] ?? 0) > (b[index] ?? 0);
}

/** Refuse tout ce qui n'a pas la forme attendue : une réponse abîmée ne doit rien installer. */
export function readPublishedVersion(raw: unknown): PublishedVersion | null {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (typeof data !== "object" || data === null) return null;
  const { version, minimumApp, checksum, size, notes } = data as Record<string, unknown>;
  if (typeof version !== "string" || !VERSION.test(version)) return null;
  if (typeof minimumApp !== "string" || !VERSION.test(minimumApp)) return null;
  if (typeof checksum !== "string" || !/^[0-9a-f]{64}$/.test(checksum) || typeof size !== "number") return null;
  if (!Array.isArray(notes) || !notes.every((note) => typeof note === "string")) return null;
  return { version, minimumApp, checksum, size, notes };
}

export function planUpdate(published: PublishedVersion, gameVersion: string, apkVersion: string): AvailableUpdate | null {
  if (!isNewer(published.version, gameVersion)) return null;
  return { ...published, kind: isNewer(published.minimumApp, apkVersion) ? "apk" : "game" };
}

/** Faux dans un navigateur : la page en ligne est toujours la dernière version. */
export const canUpdate = (): boolean => Capacitor.isNativePlatform();

/** Échoue sans connexion ; null si le jeu est à jour. */
export async function findUpdate(): Promise<AvailableUpdate | null> {
  const { status, data } = await CapacitorHttp.get({
    url: `${RELEASE}/mise-a-jour.json`,
    responseType: "text",
    connectTimeout: TIMEOUT_MS,
    readTimeout: TIMEOUT_MS,
  });
  const published = status === 200 ? readPublishedVersion(data) : null;
  if (published === null) throw new Error("Description de version illisible");
  const { version: apkVersion } = await App.getInfo();
  return planUpdate(published, __APP_VERSION__, apkVersion);
}

/** Télécharge, vérifie l'empreinte puis relance le jeu sur la nouvelle version. */
export async function installUpdate({ version, checksum }: AvailableUpdate, onProgress: (percent: number) => void): Promise<void> {
  const listener = await CapacitorUpdater.addListener("download", ({ percent }) => onProgress(percent));
  try {
    const bundle = await CapacitorUpdater.download({ url: `${RELEASE}/jeu.zip`, version, checksum });
    await CapacitorUpdater.set(bundle);
  } finally {
    await listener.remove();
  }
}

/** À appeler une fois l'écran affiché : sans ce signal, l'ancienne version est remise en place. */
export async function confirmStart(): Promise<void> {
  if (canUpdate()) await CapacitorUpdater.notifyAppReady();
}

export const openApkDownload = (): void => {
  window.open(APK_URL, "_blank");
};
