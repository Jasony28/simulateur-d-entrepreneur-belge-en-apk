import { useState } from "react";
import { acquisitionCost, missingAssets } from "../../engine/assets";
import {
  acceptanceProbability,
  customerName,
  ongoingContracts,
  openOpportunities,
  serviceOf,
} from "../../engine/contracts";
import { toCents } from "../../engine/money";
import { grossAmount, isReceivable } from "../../engine/state";
import { useGameStore } from "../../store/gameStore";
import type { BillingModel, Quote } from "../../types/game";
import { AmountInput, Button } from "../components/controls";
import { Empty, Row, Section, Sheet, Tag } from "../components/layout";
import { formatDate, formatMoney, formatNumber, formatPercent, vatLabels } from "../format";
import { useGame } from "../useGame";

const MAX_PAID_INVOICES = 10;

const priceUnit = (billing: BillingModel | undefined): string => (billing === "monthly_recurring" ? "/mois" : "");

export function ContractsScreen() {
  return (
    <>
      <Opportunities />
      <Contracts />
      <Invoices />
      <Equipment />
    </>
  );
}

function Opportunities() {
  const { game, config } = useGame();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const quotes = openOpportunities(game);
  const selected = quotes.find(({ id, status }) => id === selectedId && status === "draft");

  return (
    <Section title="Demandes de devis" aside="Prix HTVA">
      {quotes.length === 0 && <Empty>Aucune demande ouverte. De nouvelles arrivent selon la saison et votre réputation.</Empty>}
      {quotes.map((quote) => {
        const service = serviceOf(quote.serviceTemplateId, config);
        const isSent = quote.status === "sent";
        return (
          <button
            key={quote.id}
            type="button"
            disabled={isSent}
            onClick={() => setSelectedId(quote.id)}
            className="flex w-full justify-between gap-4 border-t border-line py-3 text-left first:border-t-0 enabled:active:bg-paper"
          >
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold">{service?.label}</span>
              <span className="block text-sm text-muted">{customerName(game, quote.customerId)}</span>
              <span className="block text-sm text-muted">
                {formatNumber(quote.labourHours)} h{priceUnit(service?.billing)}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[15px] font-semibold">
                {formatMoney(isSent ? quote.netPrice : (quote.customerCounterOffer ?? quote.marketPrice))}
                {priceUnit(service?.billing)}
              </span>
              <span className="block text-sm text-muted">
                {isSent ? `Réponse le ${formatDate(quote.decisionOn ?? quote.validUntil)}` : `Jusqu'au ${formatDate(quote.validUntil)}`}
              </span>
              <span className={`block text-sm font-semibold ${isSent ? "text-muted" : "text-accent"}`}>
                {isSent ? "Devis envoyé" : "Répondre"}
              </span>
            </span>
          </button>
        );
      })}
      {selected !== undefined && <QuoteSheet quote={selected} onClose={() => setSelectedId(null)} />}
    </Section>
  );
}

function QuoteSheet({ quote, onClose }: { readonly quote: Quote; readonly onClose: () => void }) {
  const { game, config } = useGame();
  const { sendQuote, acceptCustomerOffer, declineOpportunity } = useGameStore.getState();
  const [price, setPrice] = useState(Math.round(quote.marketPrice / 100));
  const service = serviceOf(quote.serviceTemplateId, config);
  if (service === undefined) return null;
  const unit = priceUnit(service.billing);
  const missing = missingAssets(game, service, config);
  const budget = quote.customerCounterOffer;
  const answer = (action: () => void) => (): void => {
    action();
    onClose();
  };

  return (
    <Sheet
      title={service.label}
      subtitle={customerName(game, quote.customerId)}
      onClose={onClose}
      footer={
        missing.length > 0 ? (
          <p className="text-[15px] text-danger">
            Matériel manquant : {missing.map(({ label }) => label.toLowerCase()).join(", ")}. Voir « Matériel » plus bas.
          </p>
        ) : (
          <div className="grid gap-2">
            <Button disabled={price <= 0} onClick={answer(() => sendQuote(quote.id, toCents(price)))}>
              Envoyer mon devis à {formatMoney(toCents(price))}
            </Button>
            {budget !== null && (
              <Button variant="secondary" onClick={answer(() => acceptCustomerOffer(quote.id))}>
                Signer au budget du client, {formatMoney(budget)}
              </Button>
            )}
          </div>
        )
      }
    >
      <Row label="Travail" value={`${formatNumber(quote.labourHours)} h${unit}`} />
      <Row label="Budget annoncé par le client" value={budget === null ? "Non précisé" : `${formatMoney(budget)}${unit}`} />
      <Row
        label="Coût estimé"
        detail="Fait par un salarié, produits compris"
        value={`${formatMoney(quote.estimatedCost)}${unit}`}
      />
      <Row label="Paiement" detail={vatLabels[quote.vatTreatment]} value={`${quote.paymentTermDays} jours`} />
      <div className="mt-4">
        <AmountInput label="Votre prix HTVA" value={price} step={service.billing === "monthly_recurring" ? 25 : 50} onChange={setPrice} />
        <div className="mt-2">
          <Row label="Marge si un salarié fait le travail" value={formatMoney(toCents(price) - quote.estimatedCost)} tone={toCents(price) < quote.estimatedCost ? "danger" : "accent"} />
          <Row label="Chance d'accord" value={formatPercent(acceptanceProbability(game, quote, toCents(price), config))} />
        </div>
      </div>
      <button
        type="button"
        onClick={answer(() => declineOpportunity(quote.id))}
        className="mt-1 min-h-11 text-[15px] font-semibold text-muted underline"
      >
        Refuser cette demande
      </button>
    </Sheet>
  );
}

function Contracts() {
  const { game, config } = useGame();
  const contracts = ongoingContracts(game);
  return (
    <Section title="Contrats en cours" aside={contracts.length > 0 ? `${contracts.length}` : undefined}>
      {contracts.length === 0 && <Empty>Aucun contrat pour l'instant.</Empty>}
      {contracts.map((contract) => {
        const isRecurring = contract.billing === "monthly_recurring";
        return (
          <Row
            key={contract.id}
            label={<span className="font-semibold">{serviceOf(contract.serviceTemplateId, config)?.label}</span>}
            detail={
              <>
                {customerName(game, contract.customerId)}
                <br />
                {contract.status === "planned"
                  ? `Commence le ${formatDate(contract.startsOn)}`
                  : `${formatNumber(contract.completedHours)} h sur ${formatNumber(contract.requiredHours)} h${isRecurring ? " ce mois-ci" : ""}`}
              </>
            }
            value={`${formatMoney(contract.netPrice)}${priceUnit(contract.billing)}`}
            valueDetail={
              isRecurring
                ? `Satisfaction ${contract.quality} %`
                : contract.endsOn && `Avant le ${formatDate(contract.endsOn)}`
            }
            tone={
              (isRecurring && contract.quality < 55) || (contract.endsOn !== null && contract.endsOn < game.currentDate)
                ? "danger"
                : "normal"
            }
          />
        );
      })}
    </Section>
  );
}

function Invoices() {
  const { game } = useGame();
  const receivable = game.invoices.filter(isReceivable).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const paid = game.invoices
    .filter(({ status }) => status === "paid")
    .sort((a, b) => (b.paidOn ?? "").localeCompare(a.paidOn ?? ""))
    .slice(0, MAX_PAID_INVOICES);
  const total = receivable.reduce((sum, invoice) => sum + grossAmount(invoice), 0);

  return (
    <Section title="Factures" aside={`À recevoir : ${formatMoney(total)}`}>
      {receivable.length + paid.length === 0 && <Empty>Les factures partent en fin de mois ou en fin de mission.</Empty>}
      {[...receivable, ...paid].map((invoice) => (
        <Row
          key={invoice.id}
          label={
            <>
              {invoice.number}{" "}
              {invoice.status === "paid" ? (
                <Tag tone="accent">Payée</Tag>
              ) : invoice.status === "overdue" ? (
                <Tag tone="danger">En retard</Tag>
              ) : (
                <Tag tone="neutral">En attente</Tag>
              )}
            </>
          }
          detail={customerName(game, invoice.customerId)}
          value={formatMoney(grossAmount(invoice))}
          valueDetail={invoice.paidOn === null ? `Échéance ${formatDate(invoice.dueOn)}` : `Le ${formatDate(invoice.paidOn)}`}
          tone={invoice.status === "overdue" ? "danger" : "normal"}
        />
      ))}
    </Section>
  );
}

function Equipment() {
  const { game, config } = useGame();
  const acquireAsset = useGameStore((state) => state.acquireAsset);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = config.sector.assets.find(({ id }) => id === selectedId);
  const choose = (financing: "owned" | "leased") => (): void => {
    if (selected !== undefined) acquireAsset(selected.id, financing);
    setSelectedId(null);
  };

  return (
    <Section title="Matériel" aside="Prix HTVA">
      {config.sector.assets.map((template) => {
        const owned = game.assets.find(({ templateId }) => templateId === template.id);
        return (
          <Row
            key={template.id}
            label={template.label}
            detail={`Entretien ${formatMoney(toCents(template.monthlyRunningCost))}/mois`}
            value={
              owned !== undefined ? (
                <span className="text-muted">
                  {owned.financing === "leased" ? `Leasing jusqu'au ${formatDate(owned.leaseEndsOn)}` : "En service"}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setSelectedId(template.id)}
                  className="min-h-11 rounded-md border border-[#9fb0aa] px-3 font-semibold text-accent"
                >
                  Acquérir
                </button>
              )
            }
          />
        );
      })}
      {selected !== undefined && (
        <Sheet
          title={selected.label}
          onClose={() => setSelectedId(null)}
          footer={
            <div className="grid gap-2">
              <Button disabled={!acquisitionCost(game, selected, config).isAffordable} onClick={choose("owned")}>
                Acheter, {formatMoney(acquisitionCost(game, selected, config).total)} TVAC
              </Button>
              {selected.monthlyLeasePrice !== null && (
                <Button variant="secondary" onClick={choose("leased")}>
                  Prendre en leasing, {formatMoney(toCents(selected.monthlyLeasePrice))}/mois
                </Button>
              )}
            </div>
          }
        >
          <Row label="Prix d'achat HTVA" value={formatMoney(toCents(selected.purchasePrice))} />
          <Row label="Amortissement" value={`${selected.depreciationYears} ans`} />
          <Row label="Entretien et usage" value={`${formatMoney(toCents(selected.monthlyRunningCost))}/mois`} />
          {selected.leaseMonths !== null && <Row label="Durée du leasing" detail="Sans sortie anticipée" value={`${selected.leaseMonths} mois`} />}
        </Sheet>
      )}
    </Section>
  );
}
