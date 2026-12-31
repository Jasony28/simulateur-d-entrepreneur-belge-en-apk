import { weeklyHoursIfSigned, workload } from "../../engine/contracts";
import type { Quote } from "../../types/game";
import { formatNumber } from "../format";
import { useGame } from "../useGame";
import { Row } from "./layout";

/** Heures déjà vendues face aux heures disponibles, par semaine. */
export function WorkloadRow() {
  const { game, config } = useGame();
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(game, config);
  const isOverloaded = weeklyCommittedHours > weeklyCapacityHours;
  return (
    <Row
      label="Heures vendues par semaine"
      detail={isOverloaded ? "Vous manquez de bras : des heures ne seront pas prestées." : "Vous et votre équipe présente."}
      value={`${formatNumber(weeklyCommittedHours)} h`}
      valueDetail={`sur ${formatNumber(weeklyCapacityHours)} h`}
      tone={isOverloaded ? "danger" : "normal"}
    />
  );
}

/** La même charge, une fois cette demande signée. */
export function WorkloadIfSignedRow({ offer }: { readonly offer: Pick<Quote, "serviceTemplateId" | "labourHours"> }) {
  const { game, config } = useGame();
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(game, config);
  const added = weeklyHoursIfSigned(game, offer, config);
  const total = weeklyCommittedHours + added;
  const isOverloaded = total > weeklyCapacityHours;
  return (
    <Row
      label="Avec ce contrat"
      detail={`Environ ${formatNumber(added)} h de plus par semaine${isOverloaded ? ". Vous manquerez de bras." : ""}`}
      value={`${formatNumber(total)} h`}
      valueDetail={`sur ${formatNumber(weeklyCapacityHours)} h`}
      tone={isOverloaded ? "danger" : "normal"}
    />
  );
}
