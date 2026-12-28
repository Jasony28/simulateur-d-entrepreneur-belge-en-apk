import { candidateCosts, refusalCost, takeoverFor } from "../../engine/cleaning/takeover";
import { traitsOf } from "../../engine/team";
import { Row } from "../components/layout";
import { formatExactMoney, formatMoney, formatPercent } from "../format";
import { useGame } from "../useGame";

/** Personnes attachées au chantier gagné : salaire, ancienneté et ce que coûterait un licenciement. */
export function TakeoverDetails({ contractId }: { readonly contractId: string | null }) {
  const { game, config } = useGame();
  const takeover = takeoverFor(game, contractId);
  if (takeover === undefined) return null;
  return (
    <div className="mt-4">
      <h3 className="text-[15px] font-bold">Personnel à reprendre</h3>
      {candidateCosts(game, takeover, config).map(({ candidate, seniorityYears, monthlyCost, noticeWeeks, dismissalCost }) => (
        <Row
          key={candidate.name}
          label={<span className="font-semibold">{candidate.name}</span>}
          detail={
            <>
              {formatExactMoney(candidate.grossRate)}/h brut, {formatPercent(candidate.workShare)}
              <span className="block">
                {seniorityYears > 0 ? `${seniorityYears} an${seniorityYears > 1 ? "s" : ""} d'ancienneté` : "Moins d'un an d'ancienneté"}, {traitsOf(candidate).map(({ label }) => label).join(", ").toLowerCase()}
              </span>
              <span className="block">
                Licenciement : {noticeWeeks} semaine{noticeWeeks > 1 ? "s" : ""}, environ {formatMoney(dismissalCost)}
              </span>
            </>
          }
          value={formatMoney(monthlyCost)}
          valueDetail="coût par mois"
        />
      ))}
      <Row isTotal label="Refuser la reprise" detail="Indemnité et frais, 6 points de réputation" value={formatMoney(refusalCost(game, takeover, config))} tone="danger" />
    </div>
  );
}
