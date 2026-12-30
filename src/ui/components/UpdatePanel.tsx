import updates from "../../data/updates.json";
import { canUpdate, openApkDownload } from "../../platform/update";
import { useUpdateStore } from "../../store/updateStore";
import { Button } from "./controls";
import { Meter, Row, Section } from "./layout";

const formatSize = (bytes: number): string => `${(bytes / 1_000_000).toLocaleString("fr-BE", { maximumFractionDigits: 1 })} Mo`;

/** Nouvelle version proposée ; rien à l'écran si le jeu est à jour. */
export function UpdateOffer() {
  const { status, update, percent, install } = useUpdateStore();
  if (update === null) return null;
  const { version, notes, size, kind } = update;
  const isInstalling = status === "installing";
  return (
    <section aria-label="Mise à jour" className="rounded-md bg-card p-4 text-ink">
      <h2 className="text-[17px] font-bold">La version {version} est arrivée</h2>
      <ul className="mt-1.5 grid list-disc gap-1 pl-5 text-[15px] leading-snug text-muted">
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      {isInstalling ? (
        <div className="mt-3" role="status">
          <Meter value={percent / 100} />
          <p className="mt-1.5 text-sm text-muted">Téléchargement, {Math.round(percent)} %. Le jeu va redémarrer seul.</p>
        </div>
      ) : (
        <>
          {status === "failed" && (
            <p className="mt-3 text-[15px] text-danger" role="alert">
              La mise à jour n'a pas abouti. Votre partie est intacte. Vérifiez la connexion et réessayez.
            </p>
          )}
          <Button className="mt-3 w-full" onClick={kind === "game" ? () => void install() : openApkDownload}>
            {kind === "game" ? `Mettre à jour, ${formatSize(size)}` : "Télécharger le nouvel APK"}
          </Button>
          <p className="mt-2 text-sm text-muted">
            {kind === "game" ? "Votre partie est conservée." : "Installez-le par-dessus le jeu : votre partie est conservée."}
          </p>
        </>
      )}
    </section>
  );
}

const STATUS_TEXT = { checking: "Recherche en cours…", up_to_date: "Vous avez la dernière version.", offline: "Pas de réponse. Vérifiez la connexion." } as const;

/** Version installée, nouveautés et recherche manuelle, dans les réglages. */
export function UpdateSettings() {
  const { status, update, check } = useUpdateStore();
  const notes = (updates.notes as Readonly<Record<string, readonly string[]>>)[__APP_VERSION__] ?? [];
  const text = status in STATUS_TEXT ? STATUS_TEXT[status as keyof typeof STATUS_TEXT] : null;
  return (
    <Section title="Mise à jour">
      <Row label="Version installée" value={__APP_VERSION__} detail={notes.join(" ")} />
      {canUpdate() ? (
        update === null && (
          <>
            {text !== null && (
              <p className="py-2 text-[15px] text-muted" role="status">
                {text}
              </p>
            )}
            <Button variant="secondary" className="mb-2 w-full" disabled={status === "checking"} onClick={() => void check()}>
              Chercher une mise à jour
            </Button>
          </>
        )
      ) : (
        <p className="py-2 text-[15px] text-muted">En ligne, recharger la page suffit pour avoir la dernière version.</p>
      )}
      <UpdateOffer />
    </Section>
  );
}
