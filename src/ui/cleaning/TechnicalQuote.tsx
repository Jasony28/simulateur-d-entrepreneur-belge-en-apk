import { configureQuote, canIncludeHygiene, technicalQuote } from "../../engine/cleaning/quote";
import { deepServiceOf } from "../../engine/cleaning/core";
import { useGameStore } from "../../store/gameStore";
import type { Cents, Quote } from "../../types/game";
import type { PaceId } from "../../types/cleaning";
import { Segmented, Toggle } from "../components/controls";
import { Row } from "../components/layout";
import { formatExactMoney, formatMoney, formatNumber, formatPercent, formatRate } from "../format";
import { Heading, labelOf, Note, useCleaning } from "./parts";

interface TechnicalQuoteProps {
  readonly quote: Quote;
  readonly netPrice: Cents;
  /** Le rythme ou les consommables changent le prix du marché : le prix proposé suit. */
  readonly onReprice: (marketPrice: Cents) => void;
}

/** Devis technique : locaux, cadence, trajets, coûts et marge horaire réelle au prix proposé. */
export function TechnicalQuoteDetails({ quote, netPrice, onReprice }: TechnicalQuoteProps) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const site = context?.cleaning.sites[quote.id];
  const service = context && site && deepServiceOf(context.deep, site.serviceId);
  if (context === null || site === undefined || !service) return null;
  const { game, config, deep } = context;
  const technical = technicalQuote(game, site, netPrice, config);
  const configure = (changes: Parameters<typeof configureQuote>[2]): void => {
    act((state, engine) => configureQuote(state, quote.id, changes, engine));
    const market = useGameStore.getState().game?.quotes.find(({ id }) => id === quote.id)?.marketPrice;
    if (market !== undefined && market !== quote.marketPrice) onReprice(market);
  };
  const { travel } = technical;
  const isMonthly = site.visitsPerWeek > 0;
  return (
    <div className="mb-4">
      <Heading>Devis technique</Heading>
      <Row label="Surface" detail={`${labelOf(deep.floors, site.floorId)}, ${labelOf(deep.clutters, site.clutterId).toLowerCase()}`} value={`${formatNumber(site.surface)} m²`} />
      <Row label="Créneau" detail={deep.slots.find(({ id }) => id === site.slot)?.hours} value={labelOf(deep.slots, site.slot)} {...(isMonthly && { valueDetail: `${site.visitsPerWeek} fois par semaine` })} />
      <Row label="Zone" detail={`${formatNumber(travel.minutesPerVisit)} min de route par passage`} value={labelOf(deep.zones, site.zone)} />
      {service.certificationIds.length > 0 && <Row label="Formation attendue" value={service.certificationIds.map((id) => labelOf(deep.certifications, id)).join(", ")} />}
      {site.labourPrice !== null && (
        <div className="mt-3">
          <Segmented<PaceId> label="Cadence proposée" options={deep.paces.map(({ id, label }) => ({ value: id, label }))} value={site.pace} onChange={(pace) => configure({ pace })} />
          {canIncludeHygiene(service) && (
            <Toggle label="Papier et savon compris" detail={`Refacturés avec ${formatPercent(deep.settings.supplies.resaleMargin)} de marge`} isOn={site.includesHygiene} onChange={(includesHygiene) => configure({ includesHygiene })} />
          )}
        </div>
      )}
      <Row label="Cadence réelle" detail="Matériel et rythme compris" value={`${formatNumber(technical.squareMetresPerHour)} m²/h`} />
      <Row label="Temps sur place" value={`${formatRate(technical.onSiteHours)} h`} valueDetail={isMonthly ? "par mois" : undefined} />
      <Row label="Trajets aller-retour" value={`${formatRate(travel.hours)} h`} valueDetail={`${formatNumber(travel.kilometres)} km`} />
      <Row label="Salaires chargés" value={formatMoney(technical.wageCost + technical.travelWageCost)} />
      {technical.premiumCost > 0 && <Row label="Primes de nuit, week-end ou risque" value={formatMoney(technical.premiumCost)} />}
      <Row label={service.linenKgPerVisit > 0 ? "Produits et linge" : "Produits et consommables"} value={formatMoney(technical.suppliesCost)} />
      <Row label="Véhicule" value={formatMoney(technical.vehicleCost)} />
      <Row
        isTotal
        label="Marge horaire réelle"
        detail={`À ${formatMoney(netPrice)}, trajets compris`}
        value={`${formatExactMoney(technical.hourlyMargin)}/h`}
        valueDetail={formatPercent(technical.marginRate)}
        tone={technical.hourlyMargin < 0 ? "danger" : "accent"}
      />
      {technical.hourlyMargin < 0 && <Note>À ce prix, chaque heure prestée vous appauvrit.</Note>}
    </div>
  );
}
