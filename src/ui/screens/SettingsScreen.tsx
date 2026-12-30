import { useState } from "react";
import { FAST_FORWARD_CHOICES } from "../../engine/fastForward";
import { useGameStore } from "../../store/gameStore";
import { AudioInventory } from "../components/AudioInventory";
import { Button, Segmented } from "../components/controls";
import { ExportSheet } from "../components/SaveCode";
import { UpdateSettings } from "../components/UpdatePanel";
import { Section, Sheet } from "../components/layout";
import { formatPercent } from "../format";

export function SettingsScreen() {
  const { audio, hapticsEnabled, fastForwardDays } = useGameStore((state) => state.settings);
  const saveStatus = useGameStore((state) => state.saveStatus);
  const { updateAudio, setHaptics, setFastForwardDays, testSfx, saveNow, leaveToLaunch, resetGame } = useGameStore.getState();
  const [isExporting, setIsExporting] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  return (
    <>
      <Section title="Son et vibrations">
        <Volume label="Voix" value={audio.voiceVolume} disabled={audio.muted} onChange={(voiceVolume) => updateAudio({ voiceVolume })} />
        <Volume label="Effets sonores" value={audio.sfxVolume} disabled={audio.muted} onChange={(sfxVolume) => updateAudio({ sfxVolume })} onRelease={testSfx} />
        <Toggle label="Couper tous les sons" checked={audio.muted} onChange={(muted) => updateAudio({ muted })} />
        <Toggle label="Vibrations" checked={hapticsEnabled} onChange={setHaptics} />
      </Section>

      <Section title="Rythme de jeu">
        <Segmented
          label="« Prochain événement » avance au maximum de"
          options={FAST_FORWARD_CHOICES.map((days) => ({ value: String(days), label: `${days} jours` }))}
          value={String(fastForwardDays)}
          onChange={(days) => setFastForwardDays(Number(days))}
        />
      </Section>

      <AudioInventory />

      <Section title="Partie">
        <p className="pb-3 text-[15px] text-muted" role="status">
          {saveStatus === "failed"
            ? "La dernière sauvegarde a échoué. Vérifiez l'espace libre du téléphone."
            : saveStatus === "saved"
              ? "Partie enregistrée."
              : "Chaque action est enregistrée automatiquement."}
        </p>
        <div className="grid gap-2 pb-2">
          <Button onClick={() => void saveNow()}>Sauvegarder maintenant</Button>
          <Button variant="secondary" onClick={() => setIsExporting(true)}>
            Copier ma partie
          </Button>
          <Button variant="secondary" onClick={leaveToLaunch}>
            Retour à l'écran d'accueil
          </Button>
          <Button variant="danger" onClick={() => setIsResetting(true)}>
            Effacer la partie
          </Button>
        </div>
      </Section>

      <UpdateSettings />

      <Section title="À savoir">
        <p className="py-2.5 text-sm leading-relaxed text-muted">
          Jeu de simulation : les montants légaux sont simplifiés et ne remplacent pas l'avis d'un comptable.
        </p>
      </Section>

      {isExporting && <ExportSheet onClose={() => setIsExporting(false)} />}
      {isResetting && (
        <Sheet
          title="Effacer la partie ?"
          onClose={() => setIsResetting(false)}
          footer={
            <Button variant="danger" className="w-full" onClick={() => void resetGame()}>
              Effacer définitivement
            </Button>
          }
        >
          <p className="text-base leading-relaxed">
            L'entreprise et sa sauvegarde seront supprimées. Vos réglages de son sont conservés.
          </p>
        </Sheet>
      )}
    </>
  );
}

interface VolumeProps {
  readonly label: string;
  readonly value: number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
  readonly onRelease?: () => void;
}

const Volume = ({ label, value, disabled, onChange, onRelease }: VolumeProps) => (
  <label className="block border-t border-line py-2.5 first:border-t-0">
    <span className="flex justify-between text-[15px]">
      {label}
      <span className="font-semibold">{formatPercent(value)}</span>
    </span>
    <input
      type="range"
      min={0}
      max={1}
      step={0.05}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
      onPointerUp={onRelease}
      className="h-11 w-full accent-accent disabled:opacity-50"
    />
  </label>
);

interface ToggleProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

const Toggle = ({ label, checked, onChange }: ToggleProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex min-h-13 w-full items-center justify-between gap-3 border-t border-line text-left text-[15px]"
  >
    {label}
    <span className={`flex h-7 w-12 items-center rounded-full p-1 ${checked ? "justify-end bg-accent" : "bg-[#8c9ba2]"}`}>
      <span className="size-5 rounded-full bg-white" />
    </span>
  </button>
);
