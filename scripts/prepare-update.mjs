// Prépare les deux fichiers lus par le jeu pour se mettre à jour : release/jeu.zip et release/mise-a-jour.json.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const { minimumApp, notes } = JSON.parse(readFileSync("src/data/updates.json", "utf8"));
if (!notes[version]) throw new Error(`Nouveautés de la version ${version} absentes de src/data/updates.json`);

rmSync("release", { recursive: true, force: true });
mkdirSync("release");
const archive = resolve("release/jeu.zip");
execFileSync("zip", ["-qr", archive, "."], { cwd: "dist" });
const bytes = readFileSync(archive);
const checksum = createHash("sha256").update(bytes).digest("hex");
const published = { version, minimumApp, checksum, size: bytes.length, notes: notes[version] };
writeFileSync("release/mise-a-jour.json", JSON.stringify(published));
console.log(published);
