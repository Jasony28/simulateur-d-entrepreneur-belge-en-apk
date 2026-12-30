// Essai réel sur un émulateur Android : une ancienne version doit se mettre à jour seule, sans perdre la partie.
// Usage : node scripts/check-update.mjs <ancien.apk> <version attendue>
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

const [apk, expected] = process.argv.slice(2);
const APP = "be.simulateur.entrepreneur";
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8" }).trim();

async function evaluate(expression) {
  const pid = adb("shell", `pidof ${APP} || true`);
  adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
  const targets = await (await fetch("http://127.0.0.1:9333/json", { signal: AbortSignal.timeout(5000) })).json();
  const page = targets.find(({ type }) => type === "page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((done, fail) => {
      setTimeout(() => fail(new Error("sans réponse")), 5000).unref();
      socket.onerror = () => fail(new Error("connexion refusée"));
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
      socket.onmessage = ({ data }) => done(JSON.parse(data).result?.result?.value);
    });
  } finally {
    socket.close();
  }
}

async function until(label, expression, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await evaluate(expression).catch(() => false)) return console.log("ok :", label);
    await wait(1000);
  }
  console.log("Écran :", await evaluate("document.body.innerText").catch(String));
  throw new Error(`Échec : ${label}`);
}
const shows = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const click = (text) =>
  `(() => { const b = [...document.querySelectorAll("button")].find((e) => e.innerText.startsWith(${JSON.stringify(text)}) && !e.disabled); b?.click(); return Boolean(b); })()`;
const launch = () => adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`);
const restart = async () => {
  adb("shell", "am", "force-stop", APP);
  await wait(2000);
  launch();
};

adb("install", "-r", apk);
launch();
await until("ancienne version affichée", shows("Version 0.0.1"), 180);
await until("nouvelle partie", click("Nouvelle partie"));
await until("entreprise créée", click("Créer l'entreprise"));
await until("partie en cours", shows("Réellement disponible"));
await wait(4000);
await restart();
await until("partie retrouvée avant la mise à jour", shows("Reprendre Net & Clair"));
await until("mise à jour proposée", shows(`La version ${expected} est arrivée`));
await until("installation lancée", click("Mettre à jour"));
await until("nouvelle version affichée", shows(`Version ${expected}`), 180);
await until("partie conservée", shows("Reprendre Net & Clair"));
await wait(15000);
await until("pas de retour arrière", shows(`Version ${expected}`));
await restart();
await until("nouvelle version gardée après redémarrage", shows(`Version ${expected}`));
await until("partie toujours là", shows("Reprendre Net & Clair"));
await until("plus rien à installer", `!${shows("est arrivée")}`);
console.log("Mise à jour vérifiée.");
process.exit(0);
