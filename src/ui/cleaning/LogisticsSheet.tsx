import { useState } from "react";
import { BUSINESS_DAYS_PER_MONTH } from "../../engine/cleaning/core";
import {
  dailyUsage,
  facilityOf,
  hasLaundry,
  laundryCostPerKg,
  moveFacility,
  productUnitsPerHour,
  restock,
  setAutoRestock,
  setProductRange,
  suggestedOrder,
  SUPPLY_IDS,
  SUPPLY_LABELS,
  unitCost,
} from "../../engine/cleaning/supplies";
import { contextOf, ownsAsset } from "../../engine/cleaning/core";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { FacilityId, ZoneId } from "../../types/cleaning";
import { Button, Toggle } from "../components/controls";
import { Meter, Row, Sheet } from "../components/layout";
import { formatDate, formatExactMoney, formatMoney, formatNumber, formatPercent } from "../format";
import type { PanelProps } from "./CleaningHub";
import { ChoiceButton, ChoiceList, Heading, labelOf, Note, useCleaning } from "./parts";

export function LogisticsSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [isMoving, setIsMoving] = useState(false);
  if (context === null) return null;
  const { game, config, cleaning, deep } = context;
  const engine = contextOf(game, config);
  if (engine === null) return null;
  const usage = dailyUsage(game, config);
  const facility = facilityOf(engine);
  const { laundry, supplies } = deep.settings;
  const hasDoser = ownsAsset(game, supplies.doserAssetId);

  return (
    <Sheet title="Stock et dépôt" subtitle={`${facility.label}, ${labelOf(deep.zones, cleaning.facility.zone)}`} onClose={onClose}>
      <Heading>Consommables</Heading>
      {SUPPLY_IDS.map((supply) => {
        const stock = cleaning.stock[supply];
        const days = usage[supply] > 0 ? Math.floor(stock / usage[supply]) : null;
        const units = suggestedOrder(game, supply, config);
        const order = cleaning.orders.find((item) => item.supply === supply);
        const isLow = days !== null && days < 3;
        return (
          <div key={supply} className="border-t border-line py-2.5 first:border-t-0">
            <div className="flex justify-between gap-3 text-[15px]">
              <span className="font-semibold">{SUPPLY_LABELS[supply]}</span>
              <span className={`shrink-0 ${isLow ? "font-semibold text-danger" : ""}`}>{days === null ? "Pas utilisé" : `${formatNumber(days)} jour${days > 1 ? "s" : ""}`}</span>
            </div>
            <div className="my-1.5">
              <Meter value={stock / facility.capacity[supply]} isAlert={isLow} />
            </div>
            <p className="text-sm text-muted">
              {formatNumber(stock)} unités sur {formatNumber(facility.capacity[supply])}, {formatExactMoney(unitCost(game, supply, engine))} pièce
              {order !== undefined && `. ${formatNumber(order.units)} livrées le ${formatDate(order.arrivesOn)}`}
            </p>
            {units > 0 && !cleaning.isAutoRestock && (
              <button type="button" onClick={() => act((state, current) => restock(state, supply, current))} className="min-h-11 text-[15px] font-semibold text-accent underline">
                Commander {formatNumber(units)} unités
              </button>
            )}
          </div>
        );
      })}
      <Toggle
        label="Réassort automatique"
        detail={`Commande sous ${supplies.reorderDays} jours de stock. Une rupture se dépanne au magasin, ${formatNumber(supplies.emergencyPriceFactor * 100)} % du prix.`}
        isOn={cleaning.isAutoRestock}
        onChange={(isOn) => act((state) => setAutoRestock(state, isOn))}
      />

      <ChoiceList label="Gamme de produits">
        {deep.ranges.map(({ id, label, description }) => {
          const priced = { ...engine, cleaning: { ...cleaning, range: id } };
          return (
            <ChoiceButton
              key={id}
              label={label}
              detail={description}
              aside={`${formatExactMoney(unitCost(game, "products", priced) * productUnitsPerHour(game, priced))}/h`}
              isOn={cleaning.range === id}
              onClick={() => act((state) => setProductRange(state, id))}
            />
          );
        })}
      </ChoiceList>
      <Note>{hasDoser ? "Votre centrale de dilution dose au plus juste." : "Une centrale de dilution, dans Contrats puis Matériel, évite le gaspillage des concentrés."}</Note>

      <Heading>Stockage</Heading>
      <Row
        label={facility.label}
        detail={facility.bulkDiscount > 0 ? `Remise de volume ${formatPercent(facility.bulkDiscount)}` : "Pas de remise de volume"}
        value={facility.monthlyRent === 0 ? "Gratuit" : formatMoney(toCents(facility.monthlyRent))}
        valueDetail={facility.monthlyRent === 0 ? undefined : "HTVA par mois"}
      />
      <Button variant="secondary" className="mt-1 w-full" onClick={() => setIsMoving(true)}>
        Changer de lieu
      </Button>

      <Heading>Linge et microfibres</Heading>
      <Row
        label={hasLaundry(game, engine) ? "Blanchisserie interne" : "Blanchisserie extérieure"}
        detail={
          hasLaundry(game, engine)
            ? "Lavée la veille, prête le lendemain"
            : `Sur place : ${formatExactMoney(toCents(laundry.inHouseCostPerKg))} le kilo, avec un dépôt et une ligne de lavage`
        }
        value={formatExactMoney(laundryCostPerKg(game, engine))}
        valueDetail="le kilo"
      />
      <Row label="Linge des gîtes" value={`${formatNumber(usage.linen * BUSINESS_DAYS_PER_MONTH * laundry.linenUnitKg)} kg`} valueDetail="par mois" />
      {isMoving && <MoveSheet onClose={() => setIsMoving(false)} />}
    </Sheet>
  );
}

function MoveSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [id, setId] = useState<FacilityId>(context?.cleaning.facility.id ?? "home");
  const [zone, setZone] = useState<ZoneId>(context?.cleaning.facility.zone ?? "centre");
  if (context === null) return null;
  const { cleaning, deep } = context;
  const target = deep.facilities.find((item) => item.id === id);
  if (target === undefined) return null;
  const isSame = id === cleaning.facility.id && zone === cleaning.facility.zone;
  const losesStock = SUPPLY_IDS.some((supply) => cleaning.stock[supply] > target.capacity[supply]);
  return (
    <Sheet
      title="Changer de lieu"
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          disabled={isSame}
          onClick={() => {
            act((state, engine) => moveFacility(state, id, zone, engine));
            onClose();
          }}
        >
          {id !== cleaning.facility.id && target.monthlyRent > 0 ? `S'installer, premier loyer ${formatMoney(toCents(target.monthlyRent))} HTVA` : "S'installer"}
        </Button>
      }
    >
      <ChoiceList label="Lieu">
        {deep.facilities.map((item) => (
          <ChoiceButton
            key={item.id}
            label={item.label}
            detail={item.description}
            aside={item.monthlyRent === 0 ? "Gratuit" : `${formatMoney(toCents(item.monthlyRent))}/mois`}
            isOn={item.id === id}
            onClick={() => setId(item.id)}
          />
        ))}
      </ChoiceList>
      <ChoiceList label="Zone de départ des tournées">
        {deep.zones.map((item) => (
          <ChoiceButton key={item.id} label={item.label} isOn={item.id === zone} onClick={() => setZone(item.id)} />
        ))}
      </ChoiceList>
      {losesStock && <p className="mt-3 text-sm font-semibold text-warn">Une partie du stock ne rentre pas et sera perdue.</p>}
    </Sheet>
  );
}
