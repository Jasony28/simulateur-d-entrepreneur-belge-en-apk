import { useState } from "react";
import { contextOf } from "../../engine/cleaning/core";
import { siteHours, technicalQuote } from "../../engine/cleaning/quote";
import { buyerOf, depositFor, depositsHeld, isEligible, openTenders, ownScores, priceBounds, publicReceivables, submitBid, tenderRequirements } from "../../engine/cleaning/tenders";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { PublicTender } from "../../types/cleaning";
import { AmountInput, Button } from "../components/controls";
import { Empty, Row, Sheet, Tag } from "../components/layout";
import { WorkloadIfSignedRow, WorkloadRow } from "../components/WorkloadRow";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney, formatNumber, formatPercent } from "../format";
import type { PanelProps } from "./CleaningHub";
import { describePremises, describeRound, Heading, Note, useCleaning } from "./parts";

export function TendersSheet({ onClose }: PanelProps) {
  return (
    <Sheet title="Appels d'offres publics" subtitle="Longs, sérieux, et payés à leur rythme" onClose={onClose}>
      <TenderList />
    </Sheet>
  );
}

/** Marchés ouverts, résultats récents et cautionnements ; partagé avec l'écran Contrats. */
export function TenderList() {
  const context = useCleaning();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (context === null) return null;
  const { game, config, cleaning } = context;
  const open = openTenders(game);
  const closed = cleaning.tenders.filter(({ ranking }) => ranking !== null).reverse();
  const selected = cleaning.tenders.find(({ id }) => id === selectedId);
  const deposits = depositsHeld(game);
  return (
    <>
      <WorkloadRow />
      {open.length === 0 && <Empty>Aucun marché ouvert. Les communes, écoles et CPAS en publient régulièrement.</Empty>}
      {[...open, ...closed].map((tender) => {
        const own = tender.ranking?.findIndex(({ isOwn }) => isOwn) ?? -1;
        return (
          <button key={tender.id} type="button" onClick={() => setSelectedId(tender.id)} className="block w-full border-t border-line text-left active:bg-paper">
            <Row
              label={<span className="font-semibold">{tender.customerName}</span>}
              detail={
                <>
                  {tender.durationMonths} mois, {tender.ranking === null ? `offres jusqu'au ${formatDate(tender.closesOn)}` : `attribué le ${formatDate(tender.closesOn)}`}
                  <span className="mt-1 block">
                    {tender.ranking !== null ? (
                      <Tag tone={own === 0 ? "accent" : "neutral"}>{own === 0 ? "Remporté" : own > 0 ? `Classé ${own + 1}e` : "Sans votre offre"}</Tag>
                    ) : tender.bid !== null ? (
                      <Tag tone="accent">Offre remise</Tag>
                    ) : isEligible(game, tender, config) ? (
                      <Tag tone="neutral">À étudier</Tag>
                    ) : (
                      <Tag tone="warn">Conditions manquantes</Tag>
                    )}
                  </span>
                </>
              }
              value={formatMoney(tender.bid?.monthlyPrice ?? tender.estimate)}
              valueDetail={tender.bid === null ? "estimé/mois" : "votre prix/mois"}
            />
          </button>
        );
      })}
      {(deposits > 0 || publicReceivables(game) > 0) && (
        <>
          <Heading>Argent en attente</Heading>
          <Row label="Cautionnements bloqués" detail="Rendus à la fin des marchés" value={formatMoney(deposits)} />
          <Row label="Factures publiques à recevoir" value={formatMoney(publicReceivables(game))} />
        </>
      )}
      {selected !== undefined && <TenderSheet tender={selected} onClose={() => setSelectedId(null)} />}
    </>
  );
}

function TenderSheet({ tender, onClose }: { readonly tender: PublicTender; readonly onClose: () => void }) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [price, setPrice] = useState(Math.round((tender.bid?.monthlyPrice ?? tender.estimate) / 100));
  if (context === null) return null;
  const { game, config, deep } = context;
  const engine = contextOf(game, config);
  const buyer = engine === null ? undefined : buyerOf(engine, tender.buyerId);
  if (buyer === undefined) return null;
  const { weights } = buyer;
  const isOpen = tender.ranking === null;
  const net = toCents(price);
  const { min, max } = priceBounds(tender);
  const isInRange = net >= min && net <= max;
  const eligible = isEligible(game, tender, config);
  const scores = ownScores(game, tender, config);
  const technical = technicalQuote(game, tender.site, net, config);
  const deposit = depositFor(net, tender.durationMonths, config);
  return (
    <Sheet
      title={tender.customerName}
      subtitle={`${buyer.label}, marché de ${tender.durationMonths} mois`}
      onClose={onClose}
      {...(isOpen && {
        footer: (
          <Button
            className="w-full"
            disabled={!eligible || !isInRange}
            onClick={() => {
              act((state, current) => submitBid(state, tender.id, net, current));
              onClose();
            }}
          >
            {!eligible ? "Une condition manque" : !isInRange ? `Entre ${formatMoney(min)} et ${formatMoney(max)}` : `${tender.bid === null ? "Remettre" : "Modifier"} l'offre à ${formatMoney(net)}/mois`}
          </Button>
        ),
      })}
    >
      <Note>
        {describePremises(tender.site, deep)}. {describeRound(tender.site, deep)}.
      </Note>
      {tender.ranking !== null && (
        <>
          <Heading>Classement publié</Heading>
          {tender.ranking.map((score, index) => (
            <Row
              key={score.name}
              label={<span className={score.isOwn ? "font-bold" : ""}>{`${index + 1}. ${score.name}`}</span>}
              detail={`Prix ${score.pricePoints}, qualité ${score.qualityPoints}, réactivité ${score.reactivityPoints}. Offre ${formatMoney(score.monthlyPrice)}`}
              value={`${score.total} pts`}
              tone={score.isOwn ? "accent" : "normal"}
            />
          ))}
        </>
      )}
      <Heading>Critères d'attribution</Heading>
      <Row label="Prix" detail="Le moins cher reçoit tous les points, les autres en proportion" value={`${weights.price} pts`} />
      <Row label="Qualité et environnement" detail={isOpen ? `Votre dossier vaut ${formatPercent(scores.quality)}` : undefined} value={isOpen ? `${formatNumber(weights.quality * scores.quality)} / ${weights.quality}` : `${weights.quality} pts`} />
      <Row label="Réactivité" detail={isOpen ? `Votre dossier vaut ${formatPercent(scores.reactivity)}` : undefined} value={isOpen ? `${formatNumber(weights.reactivity * scores.reactivity)} / ${weights.reactivity}` : `${weights.reactivity} pts`} />
      {isOpen && (
        <>
          <Heading>Votre charge de travail</Heading>
          <WorkloadRow />
          <WorkloadIfSignedRow offer={{ serviceTemplateId: tender.site.serviceId, labourHours: siteHours(game, tender.site, deep) }} />
          <Heading>Conditions</Heading>
          {tenderRequirements(game, tender, config).map(({ label, isMet }) => (
            <Row key={label} label={label} value={isMet ? "Rempli" : "Manque"} tone={isMet ? "accent" : "danger"} />
          ))}
          <div className="mt-4">
            <AmountInput label="Votre prix mensuel HTVA" hint={`Estimation publiée : ${formatMoney(tender.estimate)}. ${tender.rivals.length} concurrents attendus.`} value={price} step={25} onChange={setPrice} />
          </div>
          <Row label="Coût technique" detail={`${formatNumber(technical.onSiteHours)} h sur place et ${formatNumber(technical.travel.hours)} h de route`} value={`${formatMoney(technical.totalCost)}/mois`} />
          <Row label="Marge horaire réelle" value={`${formatExactMoney(technical.hourlyMargin)}/h`} tone={technical.hourlyMargin < 0 ? "danger" : "accent"} />
        </>
      )}
      <Heading>Argent</Heading>
      <Row label="Cautionnement" detail="Bloqué à la signature, rendu à la fin" value={deposit === 0 ? "Aucun" : formatMoney(deposit)} />
      <Row label="Délai de paiement" value={`${tender.paymentTermDays} jours`} />
      <Row label="Révision du prix" detail="Suit l'indexation des salaires" value="Prévue" />
      <Row label={isOpen ? "Clôture" : "Attribution"} value={formatDateWithYear(tender.closesOn)} />
      {isOpen && <Note>Le personnel déjà en place peut faire partie du lot.</Note>}
    </Sheet>
  );
}
