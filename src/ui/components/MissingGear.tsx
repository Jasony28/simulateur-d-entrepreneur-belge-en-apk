import { acquireAsset, acquisitionCost, missingAssets } from "../../engine/assets";
import { acquirePermit, exceedsFinancialCapacity, missingPermits, permitObstacle } from "../../engine/mechanics";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { ServiceTemplate } from "../../types/game";
import { formatMoney } from "../format";
import { useGame } from "../useGame";
import { Button } from "./controls";

/** Ce qui manque pour répondre à la demande, à prendre sans quitter le devis. */
export function MissingGear({ service }: { readonly service: ServiceTemplate }) {
  const { game, config } = useGame();
  const { act } = useGameStore.getState();
  return (
    <div className="grid gap-2">
      <p className="text-[15px]">Pour répondre à cette demande, il vous manque :</p>
      {missingAssets(game, service, config).map((template) => {
        const isLeased = template.monthlyLeasePrice !== null;
        const cost = acquisitionCost(game, template, config);
        return (
          <Button
            key={template.id}
            variant="secondary"
            disabled={exceedsFinancialCapacity(game, template, config) || (!isLeased && !cost.isAffordable)}
            onClick={() => act((state, engine) => acquireAsset(state, template.id, isLeased ? "leased" : "owned", engine))}
          >
            {template.label}, {isLeased ? `leasing ${formatMoney(toCents(template.monthlyLeasePrice ?? 0))}/mois` : `achat ${formatMoney(cost.total)}`}
          </Button>
        );
      })}
      {missingPermits(game, service, config).map((template) => (
        <Button
          key={template.id}
          variant="secondary"
          disabled={permitObstacle(game, template, config) !== null}
          onClick={() => act((state, engine) => acquirePermit(state, template.id, engine))}
        >
          {template.label}, {formatMoney(toCents(template.cost))}
          {template.monthlyCost > 0 && `, puis ${formatMoney(toCents(template.monthlyCost))}/mois`}
          {permitObstacle(game, template, config) !== null && <span className="block text-sm font-normal">Pas encore possible</span>}
        </Button>
      ))}
    </div>
  );
}
