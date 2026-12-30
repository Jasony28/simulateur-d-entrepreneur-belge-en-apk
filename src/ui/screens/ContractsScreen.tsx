import { useState } from "react";
import { acquireAsset, acquisitionCost, missingAssets } from "../../engine/assets";
import { assessCredit, assetCreditAmount, creditTerms } from "../../engine/banking";
import { lateChargesFor, nextCollectionStep, nextStepAllowedOn, type CollectionStep } from "../../engine/collections";
import {
  customerName,
  ongoingContracts,
  openOpportunities,
  serviceOf,
} from "../../engine/contracts";
import { acquirePermit, acquisitionCostOf, directCosts, exceedsFinancialCapacity, missingPermits, permitObstacle } from "../../engine/mechanics";
import { toCents } from "../../engine/money";
import {
  acceptanceProbability,
  depositOptions,
  indexationClause,
  MARGIN_CHOICES,
  marginOf,
  priceForMargin,
  termOptions,
  vatOptions,
  type IndexationClause,
  type QuoteTerms,
} from "../../engine/quotes";
import { grossAmount, isReceivable } from "../../engine/state";
import { subcontractOf, subcontractPrice } from "../../engine/subcontracting";
import { useGameStore } from "../../store/gameStore";
import type { AssetTemplate, BillingModel, ClientContract, Invoice, Quote, ServiceTemplate, VatTreatment } from "../../types/game";
import { haggling } from "../../data/progress";
import { callObstacle, startCall } from "../../engine/haggling";
import { talentValue } from "../../engine/talents";
import { Avatar } from "../scene/Avatar";
import { openTenders } from "../../engine/cleaning/tenders";
import { TechnicalQuoteDetails } from "../cleaning/TechnicalQuote";
import { TenderList } from "../cleaning/TendersSheet";
import { CreditCriteria } from "../components/CreditSection";
import { AmountInput, Button, Segmented, Toggle } from "../components/controls";
import { Empty, Row, Section, Sheet, Tag } from "../components/layout";
import { Permits } from "../components/SectorPanel";
import { countryLabel, formatDate, formatMoney, formatNumber, formatPercent, vatLabels } from "../format";
import { useGame } from "../useGame";

const MAX_PAID_INVOICES = 10;

const vatChoiceLabels: Partial<Readonly<Record<VatTreatment, string>>> = {
  renovation_6: "6 %",
  standard_21: "21 %",
  reverse_charge: "Cocontractant",
};

const clauseLabels: Readonly<Record<IndexationClause, { readonly label: string; readonly detail: string }>> = {
  annual_revision: {
    label: "Clause de révision annuelle",
    detail: "Le prix suit en partie l'indexation des salaires",
  },
  fuel: { label: "Clause carburant", detail: "La facture suit le prix du diesel, à la hausse comme à la baisse" },
  annual_revision_and_fuel: {
    label: "Clause d'indexation",
    detail: "Le prix suit le diesel et, en partie, l'indexation des salaires",
  },
};

const priceUnit = (billing: BillingModel | undefined): string => (billing === "monthly_recurring" ? "/mois" : "");

export function ContractsScreen() {
  const { game } = useGame();
  const [market, setMarket] = useState<"private" | "public">("private");
  return (
    <>
      {game.cleaning !== null && (
        <div className="px-4">
          <Segmented
            label="Origine des demandes"
            options={[
              { value: "private", label: "Clients privés" },
              { value: "public", label: `Appels d'offres publics (${openTenders(game).length})` },
            ]}
            value={market}
            onChange={setMarket}
          />
        </div>
      )}
      {game.cleaning !== null && market === "public" ? (
        <Section title="Appels d'offres publics" aside="Prix HTVA">
          <TenderList />
        </Section>
      ) : (
        <Opportunities />
      )}
      <Contracts />
      <Invoices />
      <Equipment />
      <Permits />
    </>
  );
}

function Opportunities() {
  const { game, config } = useGame();
  const openEvent = useGameStore((state) => state.openEvent);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const quotes = openOpportunities(game);
  const selected = quotes.find(({ id, status }) => id === selectedId && status === "draft");

  return (
    <Section title="Demandes de devis" aside="Prix HTVA">
      {quotes.length === 0 && <Empty>Aucune demande ouverte. De nouvelles arrivent selon la saison et votre réputation.</Empty>}
      {quotes.map((quote) => {
        const service = serviceOf(quote.serviceTemplateId, config);
        const isSent = quote.status === "sent";
        const counterOffer = game.events.find(
          ({ relatedEntityId, kind, chosenOptionId }) =>
            quote.status === "negotiating" && relatedEntityId === quote.id && kind === "quote_counter_offer" && chosenOptionId === null,
        );
        return (
          <button
            key={quote.id}
            type="button"
            disabled={isSent}
            onClick={() => (counterOffer === undefined ? setSelectedId(quote.id) : openEvent(counterOffer.id))}
            className="flex w-full items-start gap-3 border-t border-line py-3 text-left first:border-t-0 enabled:active:bg-paper"
          >
            <Avatar name={customerName(game, quote.customerId)} />
            <span className="min-w-0 flex-1">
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
                {isSent ? "Devis envoyé" : counterOffer === undefined ? "Répondre" : "Contre-offre"}
              </span>
            </span>
          </button>
        );
      })}
      {selected !== undefined && <QuoteSheet quote={selected} onClose={() => setSelectedId(null)} />}
    </Section>
  );
}

/** Ce qui manque pour répondre à la demande, à prendre sans quitter le devis. */
function MissingGear({ service }: { readonly service: ServiceTemplate }) {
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

function QuoteSheet({ quote, onClose }: { readonly quote: Quote; readonly onClose: () => void }) {
  const { game, config } = useGame();
  const { sendQuote, acceptCustomerOffer, declineOpportunity, act } = useGameStore.getState();
  const [price, setPrice] = useState(Math.round(quote.marketPrice / 100));
  const vatChoices = vatOptions(quote, config);
  const depositChoices = depositOptions(quote, config);
  const [vatTreatment, setVatTreatment] = useState<VatTreatment | null>(vatChoices.length === 1 ? quote.vatTreatment : null);
  const termChoices = termOptions(game, quote, config);
  const clause = indexationClause(game, quote, config);
  const [paymentTermDays, setPaymentTermDays] = useState(quote.requestedTermDays);
  const [hasIndexation, setHasIndexation] = useState(quote.hasIndexation);
  const [depositRate, setDepositRate] = useState(depositChoices[0] ?? 0);
  const service = serviceOf(quote.serviceTemplateId, config);
  if (service === undefined) return null;
  const unit = priceUnit(service.billing);
  const missing = [...missingAssets(game, service, config), ...missingPermits(game, service, config)];
  const customer = game.customers.find(({ id }) => id === quote.customerId);
  const costs = directCosts(game, service, quote.marketPrice, quote.quantities, 1, config);
  const terms: QuoteTerms = { netPrice: toCents(price), vatTreatment: vatTreatment ?? quote.vatTreatment, depositRate, paymentTermDays, hasIndexation };
  const isRecurringService = service.billing === "monthly_recurring";
  const acquisition = acquisitionCostOf(service, toCents(price), config);
  const margin = marginOf(quote, terms.netPrice);
  const chosenMargin = MARGIN_CHOICES.find((choice) => priceForMargin(quote, choice) === terms.netPrice);
  const budget = quote.customerCounterOffer;
  const obstacle = callObstacle(game, quote, config);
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
          <MissingGear service={service} />
        ) : (
          <div className="grid gap-2">
            <Button disabled={price <= 0 || vatTreatment === null} onClick={answer(() => sendQuote(quote.id, terms))}>
              {vatTreatment === null ? "Choisissez d'abord la TVA" : `Envoyer mon devis à ${formatMoney(toCents(price))}`}
            </Button>
            <Button
              variant="secondary"
              disabled={vatTreatment === null || obstacle !== null}
              onClick={answer(() => act((state, engine) => startCall(state, quote.id, terms.vatTreatment, engine)))}
            >
              {obstacle === "called" ? "Client déjà appelé" : obstacle === "energy" ? "Trop fatigué pour négocier" : `Négocier au téléphone, énergie −${haggling.energyCost}`}
            </Button>
            {budget !== null && (
              <Button
                variant="secondary"
                disabled={vatTreatment === null}
                onClick={answer(() => acceptCustomerOffer(quote.id, terms.vatTreatment))}
              >
                Signer au budget du client, {formatMoney(budget)}
              </Button>
            )}
          </div>
        )
      }
    >
      <TechnicalQuoteDetails quote={quote} netPrice={toCents(price)} onReprice={(marketPrice) => setPrice(Math.round(marketPrice / 100))} />
      <Row label="Travail" value={`${formatNumber(quote.labourHours)} h${unit}`} />
      <Row label="Budget annoncé par le client" value={budget === null ? "Non précisé" : `${formatMoney(budget)}${unit}`} />
      <Row
        label="Coût estimé"
        detail={
          costs.length === 0
            ? "Fait par un salarié"
            : `Fait par un salarié, avec ${costs.map(({ label, net }) => `${label.toLowerCase()} ${formatMoney(net)}`).join(", ")}`
        }
        value={`${formatMoney(quote.estimatedCost)}${unit}`}
      />
      {quote.quantities.kilometres > 0 && <Row label="Distance" value={`${formatNumber(quote.quantities.kilometres)} km${unit}`} />}
      {service.monthlyActivity !== null && (
        <Row label="Prix et heures" detail="Moyenne sur l'année. Le travail du mois suit la saison." value="Saisonniers" />
      )}
      {service.siteValue !== null && (
        <Row label="Chantier total" detail="Présences à enregistrer" value={formatMoney(toCents(service.siteValue))} />
      )}
      {customer !== undefined && customer.countryCode !== config.law.meta.country && (
        <Row label="Pays du client" value={countryLabel(customer.countryCode)} />
      )}
      {customer !== undefined && talentValue(game, "read_reliability") > 0 && (
        <Row
          label="Votre nez vous dit"
          value={customer.paymentReliability < 0.35 ? "Mauvais payeur" : customer.paymentReliability < 0.65 ? "Payeur moyen" : "Bon payeur"}
          tone={customer.paymentReliability < 0.35 ? "danger" : "normal"}
        />
      )}
      <Row
        label="Délai demandé par le client"
        {...(vatChoices.length === 1 && { detail: vatLabels[quote.vatTreatment] })}
        value={`${quote.requestedTermDays} jours`}
      />
      {vatChoices.length > 1 && customer !== undefined && (
        <div className="mt-3">
          <Segmented
            label="Régime de TVA"
            options={vatChoices.map((value) => ({ value, label: vatChoiceLabels[value] ?? vatLabels[value] }))}
            value={vatTreatment}
            onChange={setVatTreatment}
          />
          <p className="mt-1.5 text-sm text-muted">
            {quote.dwellingAgeYears !== null
              ? `Client particulier, logement de ${quote.dwellingAgeYears} ans.`
              : `${customer.kind === "business" ? "Client professionnel" : "Copropriété ou association"}${
                  customer.isVatRegistered ? ", assujetti à la TVA." : ", non assujetti à la TVA."
                }`}{" "}
            Un taux trop bas reste à votre charge, avec une amende.
          </p>
        </div>
      )}
      {depositChoices.length > 1 && (
        <div className="mt-4">
          <Segmented
            label="Acompte à la signature"
            options={depositChoices.map((rate) => ({ value: String(rate), label: rate === 0 ? "Aucun" : formatPercent(rate) }))}
            value={String(depositRate)}
            onChange={(value) => setDepositRate(Number(value))}
          />
        </div>
      )}
      {termChoices.length > 1 && (
        <div className="mt-4">
          <Segmented
            label="Délai de paiement proposé"
            options={termChoices.map((days) => ({ value: String(days), label: `${days} jours` }))}
            value={String(paymentTermDays)}
            onChange={(value) => setPaymentTermDays(Number(value))}
          />
        </div>
      )}
      {clause !== null && (
        <div className="mt-2">
          <Toggle {...clauseLabels[clause]} isOn={hasIndexation} onChange={setHasIndexation} />
        </div>
      )}
      <div className="mt-4">
        <Segmented
          label="Marge proposée"
          options={MARGIN_CHOICES.map((choice) => ({ value: String(choice), label: formatPercent(choice) }))}
          value={chosenMargin === undefined ? null : String(chosenMargin)}
          onChange={(value) => setPrice(Math.round(priceForMargin(quote, Number(value)) / 100))}
        />
      </div>
      <div className="mt-4">
        <AmountInput label="Votre prix HTVA" value={price} step={service.billing === "monthly_recurring" ? 25 : 50} onChange={setPrice} />
        <div className="mt-2">
          <Row label="Marge si un salarié fait le travail" detail={margin < 0 ? "Vous travaillez à perte" : `${formatPercent(margin)} du prix`} value={formatMoney(toCents(price) - quote.estimatedCost)} tone={toCents(price) < quote.estimatedCost ? "danger" : "accent"} />
          {isRecurringService && acquisition > 0 && (
            <Row label="Prospection à la signature" detail="Payée une seule fois, HTVA" value={formatMoney(acquisition)} />
          )}
          <Row label="Chance d'accord" value={formatPercent(acceptanceProbability(game, quote, terms, config))} />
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
  const [subcontractingId, setSubcontractingId] = useState<string | null>(null);
  const contracts = ongoingContracts(game);
  const selected = contracts.find(({ id }) => id === subcontractingId);
  return (
    <Section title="Contrats en cours" aside={contracts.length > 0 ? `${contracts.length}` : undefined}>
      {contracts.length === 0 && <Empty>Aucun contrat pour l'instant.</Empty>}
      {contracts.map((contract) => {
        const isRecurring = contract.billing === "monthly_recurring";
        const subcontract = subcontractOf(game, contract.id);
        const canSubcontract = subcontractPrice(game, contract, config) !== null;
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
                  : `${formatNumber(contract.completedHours)} h sur ${formatNumber(contract.requiredHours + (contract.reworkHours ?? 0))} h${isRecurring ? " ce mois-ci" : ""}${(contract.reworkHours ?? 0) > 0 ? ", reprises comprises" : ""}`}
                {subcontract !== undefined && (
                  <>
                    <br />
                    Confié à {subcontract.name}
                  </>
                )}
                {canSubcontract && (
                  <button
                    type="button"
                    onClick={() => setSubcontractingId(contract.id)}
                    className="block min-h-11 font-semibold text-accent underline"
                  >
                    Sous-traiter
                  </button>
                )}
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
      {selected !== undefined && <SubcontractSheet contract={selected} onClose={() => setSubcontractingId(null)} />}
    </Section>
  );
}

function SubcontractSheet({ contract, onClose }: { readonly contract: ClientContract; readonly onClose: () => void }) {
  const { game, config } = useGame();
  const hireSubcontractor = useGameStore((state) => state.hireSubcontractor);
  const price = subcontractPrice(game, contract, config);
  if (price === null) return null;
  return (
    <Sheet
      title="Sous-traiter la fin du chantier"
      subtitle={customerName(game, contract.customerId)}
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          onClick={() => {
            hireSubcontractor(contract.id);
            onClose();
          }}
        >
          Confier pour {formatMoney(price)}
        </Button>
      }
    >
      <Row label="Votre prix au client" value={formatMoney(contract.netPrice)} />
      <Row label="Prix du sous-traitant" detail="HTVA, sans les matériaux" value={formatMoney(price)} />
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Votre équipe se libère pour d'autres missions. À la facture, il faudra vérifier les dettes sociales et fiscales du
        sous-traitant : l'article 30bis peut vous obliger à en retenir une part.
      </p>
    </Sheet>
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
          detail={
            <>
              {customerName(game, invoice.customerId)}
              <CollectionAction invoice={invoice} />
            </>
          }
          value={formatMoney(grossAmount(invoice))}
          valueDetail={invoice.paidOn === null ? `Échéance ${formatDate(invoice.dueOn)}` : `Le ${formatDate(invoice.paidOn)}`}
          tone={invoice.status === "overdue" ? "danger" : "normal"}
        />
      ))}
    </Section>
  );
}

const STEP_LABELS: Readonly<Record<CollectionStep, string>> = {
  reminder: "Envoyer un rappel gratuit",
  formal_notice: "Mettre en demeure",
  collection: "Confier à un huissier",
};

/** Prochaine étape pour récupérer une facture échue. */
function CollectionAction({ invoice }: { readonly invoice: Invoice }) {
  const { game, config } = useGame();
  const pursueInvoice = useGameStore((state) => state.pursueInvoice);
  const step = nextCollectionStep(invoice);
  if (step === null) return null;
  const allowedOn = nextStepAllowedOn(invoice);
  if (allowedOn > game.currentDate) return <span className="block">Prochaine relance possible le {formatDate(allowedOn)}</span>;
  const charges = lateChargesFor(game, invoice, config.law);
  return (
    <button
      type="button"
      onClick={() => pursueInvoice(invoice.id)}
      className="block min-h-11 text-left font-semibold text-accent underline"
    >
      {STEP_LABELS[step]}
      {step === "formal_notice" && charges > 0 && `, + ${formatMoney(charges)} d'intérêts et indemnité`}
    </button>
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
        const units = game.assets.filter(({ templateId }) => templateId === template.id);
        const owned = template.allowsSeveral ? undefined : units[0];
        const repaired = units.map(({ unavailableUntil }) => unavailableUntil ?? "").filter((until) => until >= game.currentDate);
        return (
          <Row
            key={template.id}
            label={template.label}
            detail={`Entretien ${formatMoney(toCents(template.monthlyRunningCost))}/mois${
              template.allowsSeveral ? `. En service : ${units.length - repaired.length}` : ""
            }${repaired.map((until) => `. En panne jusqu'au ${formatDate(until)}`).join("")}`}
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
          footer={exceedsFinancialCapacity(game, selected, config) ? (
            <p className="text-[15px] text-danger">
              Capacité financière insuffisante pour un camion de plus. Voir « Véhicules et route » sur le tableau de bord.
            </p>
          ) : (
            <div className="grid gap-2">
              <Button disabled={!acquisitionCost(game, selected, config).isAffordable} onClick={choose("owned")}>
                Acheter, {formatMoney(acquisitionCost(game, selected, config).total)} TVAC
              </Button>
              {selected.monthlyLeasePrice !== null && (
                <Button variant="secondary" onClick={choose("leased")}>
                  Prendre en leasing, {formatMoney(toCents(selected.monthlyLeasePrice))}/mois
                </Button>
              )}
              <CreditPurchase template={selected} onDone={() => setSelectedId(null)} />
            </div>
          )}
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

/** Achat à crédit : la banque prête le prix HTVA, l'entreprise avance la TVA. */
function CreditPurchase({ template, onDone }: { readonly template: AssetTemplate; readonly onDone: () => void }) {
  const { game, config } = useGame();
  const requestCredit = useGameStore((state) => state.requestCredit);
  const [isOpen, setIsOpen] = useState(false);
  const product = template.kind === "vehicle" ? "vehicle" : "investment";
  const terms = creditTerms(product);
  const [months, setMonths] = useState(terms[0] ?? 0);
  const amount = assetCreditAmount(template.id, config);
  if (amount === null) return null;
  if (game.finances.creditApplication !== null) {
    return <p className="text-sm text-muted">Une demande de crédit est déjà en cours.</p>;
  }
  const request = { product, amount, months, assetTemplateId: template.id } as const;
  const assessment = assessCredit(game, request);
  return (
    <>
      <Button variant="secondary" onClick={() => setIsOpen(true)}>
        Acheter à crédit
      </Button>
      {isOpen && (
        <Sheet
          title={`Crédit : ${template.label}`}
          subtitle="Le comité répond après quelques jours ouvrables"
          onClose={() => setIsOpen(false)}
          footer={
            <Button
              className="w-full"
              onClick={() => {
                requestCredit(request);
                onDone();
              }}
            >
              Déposer la demande
            </Button>
          }
        >
          <Segmented
            label="Durée"
            options={terms.map((term) => ({ value: String(term), label: `${term} mois` }))}
            value={String(months)}
            onChange={(value) => setMonths(Number(value))}
          />
          <div className="mt-3">
            <Row label="Montant emprunté" detail="Prix HTVA. La TVA reste à avancer" value={formatMoney(amount)} />
            <Row label="Mensualité, capital et intérêts" value={formatMoney(assessment.monthlyPayment)} />
            <Row label="Intérêts sur toute la durée" value={formatMoney(assessment.totalInterest)} />
          </div>
          <CreditCriteria criteria={assessment.criteria} />
        </Sheet>
      )}
    </>
  );
}
