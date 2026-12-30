/** Contrôle hors ligne des MP3 embarqués : lit chaque fichier local et vérifie que c'est bien un MP3. */
import { sfxManifest, voiceManifest } from "../data/audioManifest";

export interface AudioFileStatus {
  /** Nom exact attendu, extension comprise. */
  readonly fileName: string;
  readonly isPresent: boolean;
}

export interface AudioInventory {
  readonly voices: readonly AudioFileStatus[];
  readonly sfx: readonly AudioFileStatus[];
}

/** Renvoie les premiers octets d'un fichier local, ou null s'il manque. */
export type FileReader = (path: string) => Promise<Uint8Array | null>;

const readLocalFile: FileReader = async (path) => {
  const response = await fetch(`.${path}`);
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
};

/** Un serveur local peut répondre une page HTML pour un fichier absent : seul le contenu fait foi. */
export function isMp3(bytes: Uint8Array): boolean {
  const [first = 0, second = 0, third = 0] = bytes;
  const hasTag = first === 0x49 && second === 0x44 && third === 0x33;
  const hasFrame = first === 0xff && (second & 0xe0) === 0xe0;
  return hasTag || hasFrame;
}

export async function checkAudioFiles(read: FileReader = readLocalFile): Promise<AudioInventory> {
  const check = async ({ path }: { readonly path: string }): Promise<AudioFileStatus> => {
    const bytes = await read(path).catch(() => null);
    return { fileName: path.slice(path.lastIndexOf("/") + 1), isPresent: bytes !== null && isMp3(bytes) };
  };
  const [voices, sfx] = await Promise.all([
    Promise.all(Object.values(voiceManifest).map(check)),
    Promise.all(Object.values(sfxManifest).map(check)),
  ]);
  return { voices, sfx };
}
