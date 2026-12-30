import { useEffect, useState } from "react";
import { checkAudioFiles, type AudioFileStatus, type AudioInventory as Inventory } from "../../engine/audioCheck";
import { Button } from "./controls";
import { Row, Section, Sheet } from "./layout";

const countPresent = (files: readonly AudioFileStatus[]): number => files.filter(({ isPresent }) => isPresent).length;

/** Voix et bruitages présents dans l'application, contrôlés sans réseau. */
export function AudioInventory() {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    void checkAudioFiles().then((result) => {
      if (isCurrent) setInventory(result);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const count = (files: readonly AudioFileStatus[] | undefined): string =>
    files === undefined ? "Contrôle en cours" : `${countPresent(files)}/${files.length}`;
  const isComplete =
    inventory !== null && [...inventory.voices, ...inventory.sfx].every(({ isPresent }) => isPresent);

  return (
    <Section title="Fichiers audio">
      <Row label="Voix chargées" value={count(inventory?.voices)} tone={isComplete ? "accent" : "normal"} />
      <Row label="Bruitages chargés" value={inventory !== null && countPresent(inventory.sfx) === 0 ? "Fabriqués par le jeu" : count(inventory?.sfx)} tone={isComplete ? "accent" : "normal"} />
      <p className="border-t border-line py-2.5 text-sm leading-relaxed text-muted">
        {isComplete
          ? "Tous les sons sont dans l'application. Voix de synthèse créées par une IA (Supertonic 3, Supertone)."
          : "Sans fichier de voix, une sonnerie annonce le message et son texte s'affiche."}
      </p>
      <Button variant="secondary" className="w-full" disabled={inventory === null} onClick={() => setIsOpen(true)}>
        Voir la liste des fichiers
      </Button>
      {isOpen && inventory !== null && (
        <Sheet title="Fichiers audio" subtitle="Noms exacts attendus" onClose={() => setIsOpen(false)}>
          <FileList title="public/audio/voices" files={inventory.voices} />
          <FileList title="public/audio/sfx" files={inventory.sfx} />
        </Sheet>
      )}
    </Section>
  );
}

const FileList = ({ title, files }: { readonly title: string; readonly files: readonly AudioFileStatus[] }) => (
  <section className="mb-4 last:mb-0">
    <h3 className="mb-1 text-[15px] font-bold">{title}</h3>
    {files.map(({ fileName, isPresent }) => (
      <div key={fileName} className="flex justify-between gap-3 border-t border-line py-2 text-sm">
        <span className="min-w-0 break-all">{fileName}</span>
        <span className={`shrink-0 font-semibold ${isPresent ? "text-accent" : "text-muted"}`}>
          {isPresent ? "Présent" : "Absent"}
        </span>
      </div>
    ))}
  </section>
);
