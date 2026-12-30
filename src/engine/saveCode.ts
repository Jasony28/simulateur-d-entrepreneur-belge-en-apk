/** Partie sous forme de texte : à garder en lieu sûr ou à reprendre sur un autre appareil. */
import type { AppSettings, GameState, SaveFile } from "../types/game";
import { CURRENT_SCHEMA_VERSION, migrateSave } from "./storage";

const PREFIX = "PATRON1-";
const CHUNK = 8192;

const through = async (bytes: Uint8Array<ArrayBuffer>, transform: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());

export async function encodeGame(game: GameState): Promise<string> {
  const text = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, game });
  const bytes = await through(new TextEncoder().encode(text), new CompressionStream("gzip"));
  let binary = "";
  for (let index = 0; index < bytes.length; index += CHUNK) binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  return PREFIX + btoa(binary);
}

/** Lève une erreur si le code est incomplet, abîmé ou vient d'une version plus récente. */
export async function decodeGame(code: string, settings: AppSettings): Promise<GameState> {
  const clean = code.replace(/\s+/g, "");
  if (!clean.startsWith(PREFIX)) throw new Error("Ce texte n'est pas un code de partie.");
  const bytes = Uint8Array.from(atob(clean.slice(PREFIX.length)), (letter) => letter.charCodeAt(0));
  const raw = JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream("gzip")))) as { schemaVersion: number; game: unknown };
  const { game } = migrateSave({ schemaVersion: raw.schemaVersion, settings, game: raw.game }) as unknown as SaveFile;
  if (typeof game?.company?.name !== "string" || typeof game.currentDate !== "string") throw new Error("Code incomplet");
  return game;
}
