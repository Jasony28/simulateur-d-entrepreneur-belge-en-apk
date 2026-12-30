import { useState } from "react";
import { encodeGame } from "../../engine/saveCode";
import { useGameStore } from "../../store/gameStore";
import { Button } from "./controls";
import { Sheet } from "./layout";

const FIELD = "h-32 w-full resize-none rounded-md border border-[#9fb0aa] p-3 text-sm break-all outline-none focus:border-accent";

/** Copier la partie en cours sous forme de texte. */
export function ExportSheet({ onClose }: { readonly onClose: () => void }) {
  const game = useGameStore((state) => state.game);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<"idle" | "copied" | "manual" | "failed">("idle");
  const copy = async (): Promise<void> => {
    if (game === null) return;
    try {
      const text = await encodeGame(game);
      setCode(text);
      await navigator.clipboard.writeText(text).then(
        () => setStatus("copied"),
        () => setStatus("manual"),
      );
    } catch {
      setStatus("failed");
    }
  };
  return (
    <Sheet
      title="Copier ma partie"
      onClose={onClose}
      footer={
        <Button className="w-full" onClick={() => void copy()}>
          {status === "copied" ? "Copier à nouveau" : "Copier le code"}
        </Button>
      }
    >
      <p className="text-base leading-relaxed">
        Le code contient toute votre partie. Collez-le dans une note ou un message à vous-même. Il permet de la reprendre après une
        réinstallation, sur un autre téléphone ou sur la version en ligne.
      </p>
      <p className="mt-2 text-[15px] font-semibold text-accent" role="status">
        {status === "copied" && "Code copié. Collez-le maintenant en lieu sûr."}
        {status === "manual" && "Copie automatique refusée : sélectionnez tout le texte ci-dessous."}
        {status === "failed" && "Le code n'a pas pu être créé sur cet appareil."}
      </p>
      {code !== "" && <textarea readOnly value={code} aria-label="Code de la partie" onFocus={(event) => event.target.select()} className={`mt-3 ${FIELD}`} />}
    </Sheet>
  );
}

/** Reprendre une partie depuis son code. */
export function ImportSheet({ onClose }: { readonly onClose: () => void }) {
  const hasGame = useGameStore((state) => state.game !== null);
  const importGame = useGameStore((state) => state.importGame);
  const [code, setCode] = useState("");
  const [hasFailed, setHasFailed] = useState(false);
  return (
    <Sheet
      title="Reprendre avec un code"
      onClose={onClose}
      footer={
        <Button className="w-full" disabled={code.trim() === ""} onClick={() => void importGame(code).then((isDone) => setHasFailed(!isDone))}>
          Reprendre cette partie
        </Button>
      }
    >
      <textarea
        value={code}
        aria-label="Code de la partie"
        placeholder="Collez ici le code, il commence par PATRON1-"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setCode(event.target.value);
          setHasFailed(false);
        }}
        className={FIELD}
      />
      {hasFailed && (
        <p className="mt-2 text-[15px] text-danger" role="alert">
          Ce code est incomplet, ou vient d'une version plus récente du jeu. Rien n'a été changé.
        </p>
      )}
      {hasGame && <p className="mt-2 text-[15px] text-muted">La partie enregistrée sur cet appareil sera remplacée.</p>}
    </Sheet>
  );
}
