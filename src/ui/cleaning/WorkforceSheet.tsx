import { useState } from "react";
import { presentStaff } from "../../engine/cleaning/core";
import {
  agencyQuote,
  averageStrain,
  benefitMonthlyCost,
  bookAgency,
  endStudent,
  hireStudent,
  insuranceSurcharge,
  isAgencyBooked,
  premiumPreview,
  recentIncidents,
  setMobility,
  setOwnerRole,
  strainSickness,
  studentHourlyCost,
  toggleBenefit,
} from "../../engine/cleaning/workforce";
import { useGameStore } from "../../store/gameStore";
import type { MobilityMode, OwnerRole, PremiumKind } from "../../types/cleaning";
import { Button, Segmented, Toggle } from "../components/controls";
import { Meter, Row, Sheet } from "../components/layout";
import { formatDate, formatExactMoney, formatMoney, formatNumber, formatPercent, formatRate } from "../format";
import type { PanelProps } from "./CleaningHub";
import { Heading, Note, useCleaning } from "./parts";

const ROLES: readonly { readonly value: OwnerRole; readonly label: string }[] = [
  { value: "office", label: "Au bureau" },
  { value: "mixed", label: "Mixte" },
  { value: "field", label: "Sur le terrain" },
];
const MOBILITIES: readonly { readonly value: MobilityMode; readonly label: string }[] = [
  { value: "car", label: "Voiture" },
  { value: "bike", label: "Vélo" },
];
const PREMIUMS: readonly { readonly kind: PremiumKind; readonly label: string }[] = [
  { kind: "night", label: "Nuit" },
  { kind: "saturday", label: "Samedi" },
  { kind: "sunday", label: "Dimanche et jours fériés" },
  { kind: "extreme", label: "Travaux extrêmes" },
];

const signed = (value: number): string => (value > 0 ? `+${value}` : `${value}`);

export function WorkforceSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  if (context === null) return null;
  const { game, config, cleaning, deep } = context;
  const { law } = config;
  const { owner } = deep.settings;
  const strain = Math.round(averageStrain(game));
  return (
    <Sheet title="Renforts et avantages" subtitle="Qui remplace, qui reste, et à quel prix" onClose={onClose}>
      <Segmented label="Votre place dans l'entreprise" options={ROLES} value={cleaning.ownerRole} onChange={(role) => act((state) => setOwnerRole(state, role))} />
      <Note>
        {formatRate(owner[cleaning.ownerRole].dailyHours)} h de terrain par jour. Énergie {signed(owner[cleaning.ownerRole].dailyEnergy)} par jour ouvrable.
      </Note>

      <Students />
      <Agency />

      <Heading>Avantages de l'équipe</Heading>
      {presentStaff(game).length === 0 && <Note>Les coûts s'afficheront avec la première embauche.</Note>}
      {deep.benefits.map(({ id, label, description, morale, departure }) => {
        const cost = benefitMonthlyCost(game, id, config);
        return (
          <Toggle
            key={id}
            label={label}
            detail={
              <>
                {description}
                <span className="block font-semibold text-ink">
                  {cost < 0 ? `Économie ${formatMoney(-cost)}` : `Coût ${formatMoney(cost)}`}/mois, moral +{morale}, départs −{formatPercent(1 - departure)}
                </span>
              </>
            }
            isOn={cleaning.benefitIds.includes(id)}
            onChange={() => act((state) => toggleBenefit(state, id))}
          />
        );
      })}

      <Heading>Trajets de l'équipe</Heading>
      <Segmented label="Mode favorisé" options={MOBILITIES} value={cleaning.mobility} onChange={(mode) => act((state) => setMobility(state, mode))} />
      <Note>
        Indemnité : voiture {formatExactMoney(law.cleaning.carAllowancePerKm.value * 100)} le kilomètre, vélo {formatExactMoney(law.cleaning.bicycleAllowancePerKm.value * 100)}. Le vélo
        ne sert que près du dépôt, sans utilitaire.
      </Note>

      <Heading>Primes par heure, en brut</Heading>
      {PREMIUMS.map(({ kind, label }) => (
        <Row key={kind} label={label} value={`+${formatExactMoney(premiumPreview(game, kind, config))}`} />
      ))}

      <Heading>Pénibilité</Heading>
      <div className="flex justify-between text-[15px]">
        <span>Fatigue moyenne de l'équipe</span>
        <span className="font-semibold">{strain} / 100</span>
      </div>
      <div className="my-2">
        <Meter value={strain / 100} isAlert={strain >= deep.settings.strain.injuryThreshold} />
      </div>
      <Row label="Risque de maladie" detail="Par rapport à une équipe reposée" value={formatPercent(strainSickness(game, config))} />
      <Row label="Accidents et arrêts liés au travail" detail="Depuis douze mois" value={recentIncidents(game)} />
      <Row label="Surprime de l'assurance loi" value={`${formatMoney(insuranceSurcharge(game, deep))}/mois`} tone={recentIncidents(game) > 0 ? "warn" : "normal"} />
      <Note>Chariots, aspirateurs dorsaux, monobrosses, EPI et produits écolabel ménagent les dos et les mains.</Note>
    </Sheet>
  );
}

function Students() {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  if (context === null) return null;
  const { game, config, cleaning, deep } = context;
  const { pool } = deep.settings;
  const quota = config.law.students.yearlyHours.value;
  const isFull = cleaning.students.length >= pool.maximumStudents;
  return (
    <>
      <Heading>Étudiants</Heading>
      {cleaning.students.map(({ id, name, weeklyHours, yearHours }) => (
        <div key={id} className="border-t border-line py-2.5 first:border-t-0">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-[15px]">
              <span className="block font-semibold">
                {name}, {weeklyHours} h par semaine
              </span>
              <span className={`block text-sm ${yearHours > quota * 0.9 ? "font-semibold text-danger" : "text-muted"}`}>
                {formatNumber(yearHours)} h sur {quota} h cette année
              </span>
            </span>
            <button type="button" onClick={() => act((state, engine) => endStudent(state, id, engine))} className="min-h-11 shrink-0 px-2 text-[15px] font-semibold text-danger underline">
              Terminer
            </button>
          </div>
          <div className="mt-1.5">
            <Meter value={yearHours / quota} isAlert={yearHours > quota * 0.9} />
          </div>
        </div>
      ))}
      <Note>
        {formatExactMoney(studentHourlyCost(game, false, config))} l'heure tout compris dans le contingent, {formatExactMoney(studentHourlyCost(game, true, config))} au-delà.
        Dimona étudiant comprise.
      </Note>
      {!isFull && (
        <div className="mt-2 grid grid-cols-3 gap-2">
          {pool.studentWeeklyHours.map((hours) => (
            <Button key={hours} variant="secondary" className="px-1!" onClick={() => act((state, engine) => hireStudent(state, hours, engine))}>
              Engager {hours}{"\u00a0"}h
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

function Agency() {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  const [people, setPeople] = useState(1);
  const [days, setDays] = useState(5);
  if (context === null) return null;
  const { game, config, cleaning, deep } = context;
  const { agency } = cleaning;
  const quote = agencyQuote(game, people, days, config);
  return (
    <>
      <Heading>Intérim</Heading>
      {agency !== null && isAgencyBooked(game) ? (
        <Row
          label={`${agency.people} intérimaire${agency.people > 1 ? "s" : ""}`}
          detail={`Du ${formatDate(agency.from)} au ${formatDate(agency.until)}`}
          value={`Rendement ${formatPercent(agency.productivity)}`}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Segmented label="Personnes" options={["1", "2", "3"].map((value) => ({ value, label: value }))} value={String(people)} onChange={(value) => setPeople(Number(value))} />
            <Segmented label="Jours" options={deep.settings.pool.agencyDays.map((value) => ({ value: String(value), label: String(value) }))} value={String(days)} onChange={(value) => setDays(Number(value))} />
          </div>
          <Button variant="secondary" className="mt-2 w-full" onClick={() => act((state, engine) => bookAgency(state, people, days, engine))}>
            Réserver {formatNumber(quote.hours)} h pour {formatMoney(quote.net)} HTVA
          </Button>
          <Note>Dès le prochain jour ouvrable. Cher, et d'un rendement qu'on découvre sur place.</Note>
        </>
      )}
    </>
  );
}
