import type { ReactNode } from "react";
import { canUseWeatherUnemployment } from "../../engine/belgianPayroll";
import { workload } from "../../engine/contracts";
import { needsPresenceRegistration } from "../../engine/events";
import { currentMonthPayroll } from "../../engine/forecast";
import {
  drivingTime,
  financialCapacity,
  hasPermit,
  mechanicOf,
  monthlyRoadCosts,
  nextDoubleHolidayPay,
  permitObstacle,
  potentialResearchSaving,
  recurringRevenue,
  type PermitObstacle,
} from "../../engine/mechanics";
import { toCents } from "../../engine/money";
import { currentStaff } from "../../engine/staffing";
import { useGameStore } from "../../store/gameStore";
import type { PermitTemplate, Policies, Weather } from "../../types/game";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney, formatNumber, formatRate } from "../format";
import { useGame } from "../useGame";
import { Toggle } from "./controls";
import { Row, Section, Tag } from "./layout";

const WEATHER_LABELS: Readonly<Record<Weather, string>> = {
  clear: "Travail possible",
  rain: "Fortes pluies, chantiers à l'arrêt",
  storm: "Tempête, chantiers à l'arrêt",
  frost: "Gel, chantiers à l'arrêt",
  heatwave: "Canicule, chantiers à l'arrêt",
  snow: "Neige, chantiers à l'arrêt",
};

/** Réglages et indicateurs du métier choisi. Rien ne s'affiche si le secteur n'a pas de règle particulière. */
export function SectorPanel() {
  const { config } = useGame();
  const has = (kind: Parameters<typeof mechanicOf>[1]): boolean => mechanicOf(config.sector, kind) !== undefined;
  return (
    <>
      {has("weather_stop") && <WeatherSection />}
      {has("presence_registration") && <PresenceSection />}
      {has("driving_time") && <TransportSection />}
      {has("recurring_revenue") && <RecurringRevenueSection />}
    </>
  );
}

function PolicyToggle({ policy, label, detail }: { readonly policy: keyof Policies; readonly label: string; readonly detail: ReactNode }) {
  const { game } = useGame();
  const setPolicy = useGameStore((state) => state.setPolicy);
  return (
    <Toggle label={label} detail={detail} isOn={game.operations.policies[policy]} onChange={(value) => setPolicy(policy, value)} />
  );
}

function WeatherSection() {
  const { game, config } = useGame();
  const { weather, operations } = game;
  const supplement = config.law.temporaryUnemployment.weatherEmployerDailySupplement.value;
  const eligible = currentStaff(game).filter((employee) =>
    canUseWeatherUnemployment(employee, config.sector.jointCommittee),
  );
  return (
    <Section title="Météo">
      <Row
        label={WEATHER_LABELS[weather]}
        {...(operations.weatherUntil !== null && { detail: `Jusqu'au ${formatDate(operations.weatherUntil)}` })}
        value={<Tag tone={weather === "clear" ? "accent" : "danger"}>{weather === "clear" ? "Normal" : "Arrêt"}</Tag>}
      />
      <PolicyToggle
        policy="weatherUnemployment"
        label="Chômage temporaire intempéries"
        detail={`${
          eligible.length === 0 ? "Pour vos futurs ouvriers" : `Ouvriers concernés : ${eligible.length}`
        }. Les jours d'arrêt, vous payez ${formatExactMoney(toCents(supplement))} par ouvrier au lieu du salaire.`}
      />
    </Section>
  );
}

function PresenceSection() {
  const { game, config } = useGame();
  const { checkinatworkSiteThreshold, presenceFineMin, presenceFineMax } = config.law.compliance;
  const isRequired = needsPresenceRegistration(game, config);
  const isMissing = isRequired && !game.operations.policies.presenceRegistration;
  return (
    <Section
      title="Présences sur chantier"
      aside={isMissing ? <Tag tone="danger">Obligation non remplie</Tag> : isRequired ? <Tag tone="accent">En ordre</Tag> : "Pas requis"}
    >
      <PolicyToggle
        policy="presenceRegistration"
        label="Enregistrer dans Checkinatwork"
        detail={`Obligatoire sur un chantier d'au moins ${formatMoney(
          toCents(checkinatworkSiteThreshold.value),
        )}. Amende de ${formatMoney(toCents(presenceFineMin.value))} à ${formatMoney(toCents(presenceFineMax.value))} en cas de contrôle.`}
      />
    </Section>
  );
}

function TransportSection() {
  const { game, config } = useGame();
  const road = monthlyRoadCosts(game, config);
  const driving = drivingTime(game, config);
  const capacity = financialCapacity(game, config);
  const { fleet } = workload(game, config);
  const { fuelPrice } = game.operations;
  return (
    <Section title="Véhicules et route" aside={fuelPrice === null ? undefined : `Diesel ${formatExactMoney(toCents(fuelPrice))}/l HTVA`}>
      {fleet.map(({ assetTemplateId, label, count, weeklyCapacityHours, weeklyCommittedHours }) => (
        <Row
          key={assetTemplateId}
          label={label}
          detail={`Véhicules : ${count}`}
          value={`${formatNumber(weeklyCommittedHours)} h`}
          valueDetail={`sur ${formatNumber(weeklyCapacityHours)} h/semaine`}
          tone={weeklyCommittedHours > weeklyCapacityHours ? "danger" : "normal"}
        />
      ))}
      <Row
        label="Carburant des tournées"
        detail={`${formatNumber(road.kilometres)} km par mois`}
        value={`${formatMoney(road.fuel)}/mois`}
      />
      <Row label="Viapass" detail="Camions de plus de 3,5 tonnes" value={`${formatMoney(road.kilometreCharge)}/mois`} />
      {driving !== null && (
        <Row
          label="Conduite par chauffeur"
          detail={`Maximum légal : ${formatNumber(driving.maxDailyHours)} h par jour, ${formatNumber(driving.maxWeeklyHours)} h par semaine`}
          value={`${formatRate(driving.dailyHours)} h par jour`}
          tone={driving.isExceeded ? "danger" : "normal"}
          {...(driving.isExceeded && { valueDetail: "Risque d'amende" })}
        />
      )}
      {capacity !== null && (
        <Row
          label="Capacité financière"
          detail={`Il faut ${formatMoney(capacity.requiredWithOneMore)} pour ajouter un camion`}
          value={formatMoney(capacity.proven)}
          tone={capacity.proven < capacity.required ? "danger" : "normal"}
        />
      )}
      <PolicyToggle
        policy="fuelClause"
        label="Clause carburant"
        detail="Les nouveaux contrats professionnels suivent le prix du diesel. Un peu moins de clients acceptent."
      />
      <PolicyToggle
        policy="exceedDrivingTime"
        label="Tolérer les dépassements de conduite"
        detail="Plus d'heures vendues, mais une amende à chaque contrôle."
      />
    </Section>
  );
}

function RecurringRevenueSection() {
  const { game, config } = useGame();
  const { monthly, customers, monthlyChurn } = recurringRevenue(game);
  const doublePay = nextDoubleHolidayPay(game, config);
  return (
    <Section title="Revenus récurrents">
      <Row label="Revenu mensuel récurrent (MRR)" detail={`Abonnements : ${customers}`} value={formatMoney(monthly)} />
      <Row
        label="Revenu perdu par mois (churn)"
        detail="Moyenne des trois derniers mois"
        value={`${formatRate(monthlyChurn * 100)} %`}
        tone={monthlyChurn > 0.03 ? "danger" : "normal"}
      />
      {doublePay !== null && (
        <Row
          label="Double pécule de vacances à prévoir"
          detail={`Brut, à payer le ${formatDateWithYear(doublePay.dueOn)}`}
          value={formatMoney(doublePay.amount)}
        />
      )}
    </Section>
  );
}

const OBSTACLES: Readonly<Record<Exclude<PermitObstacle, "already_held">, (template: PermitTemplate) => string>> = {
  headcount: ({ minimumHeadcount }) => `Il faut au moins ${minimumHeadcount} salariés.`,
  financial_capacity: () => "Votre capacité financière est insuffisante.",
  cash: () => "Vous n'avez pas assez en banque.",
};

/** Licences, assurances et inscriptions du secteur. */
export function Permits() {
  const { game, config } = useGame();
  const acquirePermit = useGameStore((state) => state.acquirePermit);
  const research = mechanicOf(config.sector, "rd_withholding_exemption");
  if (config.sector.permits.length === 0) return null;
  return (
    <Section title="Licences et obligations" aside="Prix HTVA">
      {config.sector.permits.map((template) => {
        const permit = game.operations.permits.find(({ templateId }) => templateId === template.id);
        const obstacle = permitObstacle(game, template, config);
        const saving =
          research?.permitId === template.id ? potentialResearchSaving(game, currentMonthPayroll(game, config), config) : 0;
        return (
          <div key={template.id} className="border-t border-line py-3 first:border-t-0">
            <div className="flex items-start justify-between gap-4">
              <span className="text-[15px] font-semibold">{template.label}</span>
              {hasPermit(game, template.id) ? (
                <Tag tone="accent">
                  {permit?.expiresOn == null ? "En ordre" : `Jusqu'au ${formatDateWithYear(permit.expiresOn)}`}
                </Tag>
              ) : (
                <button
                  type="button"
                  disabled={obstacle !== null}
                  onClick={() => acquirePermit(template.id)}
                  className="min-h-11 shrink-0 rounded-md border border-[#9fb0aa] px-3 text-[15px] font-semibold text-accent disabled:text-muted"
                >
                  Obtenir, {formatMoney(toCents(template.cost))}
                </button>
              )}
            </div>
            <p className="mt-1 text-sm text-muted">
              {template.description}
              {template.monthlyCost > 0 && ` Coût ensuite : ${formatMoney(toCents(template.monthlyCost))} par mois.`}
            </p>
            {saving > 0 && <p className="mt-1 text-sm font-semibold text-accent">Précompte gardé : {formatMoney(saving)} par mois.</p>}
            {obstacle !== null && obstacle !== "already_held" && (
              <p className="mt-1 text-sm text-warn">{OBSTACLES[obstacle](template)}</p>
            )}
          </div>
        );
      })}
    </Section>
  );
}
