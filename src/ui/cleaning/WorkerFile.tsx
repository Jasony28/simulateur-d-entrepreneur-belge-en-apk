import { extraHoursRoom, NEUTRAL_STRAIN, setExtraHours, setFlying } from "../../engine/cleaning/workforce";
import { profileOf } from "../../engine/cleaning/core";
import { workerWeek } from "../../engine/cleaning/planning";
import { useGameStore } from "../../store/gameStore";
import type { Employee } from "../../types/game";
import { Segmented, Toggle } from "../components/controls";
import { Row } from "../components/layout";
import { formatDateWithYear, formatPercent, formatRate } from "../format";
import { CertificationRows } from "./SpecialtiesSheet";
import { Heading, Note, useCleaning } from "./parts";

/** Partie nettoyage de la fiche d'un travailleur : fatigue, rôle, heures et formations. */
export function WorkerFile({ employee }: { readonly employee: Employee }) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  if (context === null) return null;
  const { game, config, deep } = context;
  const profile = profileOf(game, employee.id);
  const week = workerWeek(game, employee, config);
  const { pool, strain } = deep.settings;
  const room = extraHoursRoom(employee, config);
  const { extraHoursMonthlyCredit, extraHoursPremiumRate } = config.law.partTime;
  return (
    <>
      <Heading>Sur le terrain</Heading>
      <Row
        label="Fatigue"
        detail={profile.strain >= strain.injuryThreshold ? "Risque de blessure au dos" : profile.strain > NEUTRAL_STRAIN ? "Au-dessus de la normale" : "Supportable"}
        value={`${Math.round(profile.strain)} / 100`}
        tone={profile.strain >= strain.injuryThreshold ? "danger" : "normal"}
      />
      <Row label="Chantiers fixes" value={week.sites.length} valueDetail={`${formatRate(week.weeklyHours)} h par semaine`} />
      {profile.seniorityFrom !== null && <Row label="Ancienneté reprise" value={formatDateWithYear(profile.seniorityFrom)} />}
      <Toggle
        label="Équipe volante"
        detail={`Remplace au pied levé et regroupe les trajets. Salaire +${formatPercent(pool.flyingWagePremium)}.`}
        isOn={profile.role === "flying"}
        onChange={(isOn) => act((state) => setFlying(state, employee.id, isOn))}
      />
      {room > 0 && (
        <div className="mt-3">
          <Segmented
            label="Heures complémentaires par mois"
            options={pool.extraHoursChoices.filter((hours) => hours <= room).map((hours) => ({ value: String(hours), label: `${hours} h` }))}
            value={String(profile.extraMonthlyHours)}
            onChange={(value) => act((state, engine) => setExtraHours(state, employee.id, Number(value), engine))}
          />
          <Note>
            Au-delà de {extraHoursMonthlyCredit.value} h par mois, sursalaire de {formatPercent(extraHoursPremiumRate.value)}.
          </Note>
        </div>
      )}
      <Heading>Formations</Heading>
      <CertificationRows workerId={employee.id} />
      <Heading>Contrat</Heading>
    </>
  );
}
