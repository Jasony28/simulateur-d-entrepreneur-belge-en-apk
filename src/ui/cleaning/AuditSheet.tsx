import { useState } from "react";
import { auditSites, canRenegotiate, leaveSite, renegotiate, renegotiationChance, seasonalPrice, type AuditedSite } from "../../engine/cleaning/audit";
import { qualityFactors, requiredQuality, setSitePace } from "../../engine/cleaning/quality";
import { serviceOf } from "../../engine/contracts";
import { useGameStore } from "../../store/gameStore";
import type { PaceId } from "../../types/cleaning";
import { Button, Segmented } from "../components/controls";
import { Empty, Row, Sheet, Tag } from "../components/layout";
import { formatDateWithYear, formatExactMoney, formatMoney, formatPercent, formatRate } from "../format";
import type { PanelProps } from "./CleaningHub";
import { describePremises, describeRound, Heading, Note, useCleaning, VerdictTag } from "./parts";

/** Chaque contrat récurrent, du pire au meilleur, d'après les heures réellement passées. */
export function AuditSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (context === null) return null;
  const { game, config } = context;
  const sites = auditSites(game, config);
  const selected = sites.find(({ running }) => running.contract.id === selectedId);
  return (
    <Sheet title="Audit chantiers" subtitle="Marge réelle par heure, route comprise. Du pire au meilleur." onClose={onClose}>
      {sites.length === 0 && <Empty>Aucun contrat récurrent à auditer.</Empty>}
      {sites.map((site) => (
        <button
          key={site.running.contract.id}
          type="button"
          onClick={() => setSelectedId(site.running.contract.id)}
          className="block w-full border-t border-line text-left first:border-t-0 active:bg-paper"
        >
          <Row
            label={<span className="font-semibold">{site.customer}</span>}
            detail={
              <>
                {serviceOf(site.running.contract.serviceTemplateId, config)?.label}
                <span className="mt-1 block">
                  <VerdictTag verdict={site.verdict} />
                </span>
                {site.measuredMonths === 0 && <span className="block">Estimation, premier mois en cours</span>}
              </>
            }
            value={`${formatExactMoney(site.hourlyMargin)}/h`}
            valueDetail={`${formatMoney(site.monthlyMargin)}/mois`}
            tone={site.verdict === "sink" ? "danger" : "normal"}
          />
        </button>
      ))}
      {selected !== undefined && <SiteSheet site={selected} onClose={() => setSelectedId(null)} />}
    </Sheet>
  );
}

function SiteSheet({ site, onClose }: { readonly site: AuditedSite; readonly onClose: () => void }) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [isLeaving, setIsLeaving] = useState(false);
  if (context === null) return null;
  const { game, config, cleaning, deep } = context;
  const { running } = site;
  const { contract, service } = running;
  const isPublic = cleaning.publicContracts.some(({ contractId }) => contractId === contract.id);
  const endsOn = cleaning.endings[contract.id];
  const isSeasonal = serviceOf(contract.serviceTemplateId, config)?.monthlyActivity != null;

  return (
    <Sheet
      title={site.customer}
      subtitle={serviceOf(contract.serviceTemplateId, config)?.label ?? ""}
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          {!isPublic && (
            <Button
              variant="secondary"
              disabled={!canRenegotiate(game, running, config)}
              onClick={() => act((state, engine) => renegotiate(state, contract.id, engine))}
            >
              {canRenegotiate(game, running, config)
                ? `Demander ${formatPercent(deep.settings.renegotiation.increase)} de plus, ${formatPercent(renegotiationChance(running))} de chances`
                : "Hausse déjà demandée ce semestre"}
            </Button>
          )}
          {endsOn === undefined &&
            (isLeaving ? (
              <Button
                variant="danger"
                onClick={() => {
                  act((state, engine) => leaveSite(state, contract.id, engine));
                  onClose();
                }}
              >
                Confirmer : rendre le chantier dans un mois
              </Button>
            ) : (
              <Button variant="danger" onClick={() => setIsLeaving(true)}>
                Rendre ce chantier
              </Button>
            ))}
        </div>
      }
    >
      <p className="flex flex-wrap items-center gap-2">
        <VerdictTag verdict={site.verdict} />
        {isPublic && <Tag tone="neutral">Marché public</Tag>}
      </p>
      <p className="mt-2 text-[15px] leading-relaxed">{site.advice}</p>
      <Note>
        {describePremises(running.site, deep)}. {describeRound(running.site, deep)}.
      </Note>
      {endsOn !== undefined && <Note>Fin prévue le {formatDateWithYear(endsOn)}.</Note>}

      <Heading>{site.measuredMonths > 0 ? `Mois moyen, mesuré sur ${site.measuredMonths} mois` : "Mois type, d'après le devis technique"}</Heading>
      <Row label="Facturé" value={formatMoney(site.monthlyRevenue)} />
      <Row label="Heures sur place" value={`${formatRate(site.workedHours)} h`} />
      <Row label="Trajets" value={`${formatRate(site.travelHours)} h`} valueDetail={formatPercent(site.travelShare)} tone={site.travelShare > 0.2 ? "warn" : "normal"} />
      <Row label="Reprises gratuites" value={`${formatRate(site.reworkHours)} h`} tone={site.reworkHours > 1 ? "warn" : "normal"} />
      <Row label="Heures payées sans travail" detail="Fuites de pointage" value={`${formatRate(site.leakHours)} h`} />
      <Row label="Plaintes et retards" detail="Depuis trois mois" value={site.complaints} tone={site.complaints > 1 ? "warn" : "normal"} />
      <Row isTotal label="Marge réelle" value={formatMoney(site.monthlyMargin)} valueDetail={`${formatExactMoney(site.hourlyMargin)}/h`} tone={site.verdict === "sink" ? "danger" : "accent"} />
      {isSeasonal && (
        <Note>
          Contrat saisonnier : {formatMoney(seasonalPrice(contract, 1, config))} en janvier, {formatMoney(seasonalPrice(contract, 7, config))} en juillet.
        </Note>
      )}

      <Heading>
        Qualité : {site.quality} sur 100. Ce client attend {requiredQuality(running, deep)}.
      </Heading>
      {qualityFactors(game, running, config)
        .map(({ label, points }) => ({ label, points: Math.round(points) }))
        .filter(({ points }) => points !== 0)
        .map(({ label, points }) => (
          <Row key={label} label={label} value={points > 0 ? `+${points}` : `−${-points}`} tone={points < 0 ? "danger" : "normal"} />
        ))}
      <div className="mt-4">
        <Segmented<PaceId>
          label="Cadence"
          options={deep.paces.map(({ id, label }) => ({ value: id, label }))}
          value={running.site.pace}
          onChange={(pace) => act((state, engine) => setSitePace(state, contract.id, pace, engine))}
        />
        <Note>Soignée : plus d'heures, moins de plaintes. Serrée : l'inverse.{service.strictness > 1.3 && " Ce client ne pardonne presque rien."}</Note>
      </div>
    </Sheet>
  );
}
