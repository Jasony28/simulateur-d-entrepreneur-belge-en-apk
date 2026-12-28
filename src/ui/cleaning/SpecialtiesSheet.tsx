import { familyAccess } from "../../engine/cleaning/quote";
import { heldCertifications, trainingObstacle, trainWorker } from "../../engine/cleaning/workforce";
import { OWNER_ID, profileOf } from "../../engine/cleaning/core";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import { Row, Sheet, Tag } from "../components/layout";
import { formatDate, formatMoney, formatNumber } from "../format";
import type { PanelProps } from "./CleaningHub";
import { Heading, labelOf, Note, useCleaning } from "./parts";

/** Les sept familles de prestations : ce qui est ouvert, et ce qui manque pour le reste. */
export function SpecialtiesSheet({ onClose }: PanelProps) {
  const context = useCleaning();
  if (context === null) return null;
  const { game, config, deep } = context;
  const held = heldCertifications(game);
  return (
    <Sheet title="Spécialités" subtitle="Réputation, matériel et formations ouvrent de nouveaux clients" onClose={onClose}>
      {deep.families.map(({ id, label, description, constraint }) => (
        <section key={id} className="border-t border-line py-3 first:border-t-0 first:pt-0">
          <h3 className="text-[15px] font-bold">{label}</h3>
          <p className="text-sm leading-relaxed text-muted">
            {description} {constraint}
          </p>
          {familyAccess(game, id, held, config).map((access) => {
            const missing = [
              ...(access.missingReputation > 0 ? [`réputation +${access.missingReputation}`] : []),
              ...access.missingAssetLabels.map((item) => item.toLowerCase()),
            ];
            const rate = deep.services.find(({ serviceId }) => serviceId === access.serviceId)?.squareMetresPerHour ?? 0;
            return (
              <Row
                key={access.serviceId}
                label={access.label}
                detail={
                  <>
                    {formatNumber(rate)} m² par heure
                    {missing.length > 0 && <span className="block">Il manque : {missing.join(", ")}</span>}
                    {access.missingCertificationIds.length > 0 && (
                      <span className="block">Formation conseillée : {access.missingCertificationIds.map((item) => labelOf(deep.certifications, item)).join(", ")}</span>
                    )}
                  </>
                }
                value={
                  <Tag tone={missing.length > 0 ? "neutral" : access.missingCertificationIds.length > 0 ? "warn" : "accent"}>
                    {missing.length > 0 ? "Fermé" : access.isTenderOnly ? "Sur appel" : access.missingCertificationIds.length > 0 ? "Risqué" : "Ouvert"}
                  </Tag>
                }
              />
            );
          })}
        </section>
      ))}
      <Heading>Vos propres formations</Heading>
      <CertificationRows workerId={OWNER_ID} />
      <Note>Celles de l'équipe se réservent sur la fiche de chaque personne.</Note>
    </Sheet>
  );
}

const OBSTACLES = { held: "Acquise", booked: "Attendre", cash: "Trop cher" } as const;

/** Formations d'une personne : acquises, réservées ou à payer. */
export function CertificationRows({ workerId }: { readonly workerId: string }) {
  const context = useCleaning();
  const act = useGameStore((state) => state.act);
  if (context === null) return null;
  const { game, config, deep } = context;
  const { training } = profileOf(game, workerId);
  return (
    <>
      {deep.certifications.map(({ id, label, description, cost }) => {
        const obstacle = trainingObstacle(game, workerId, id, config);
        const isBooked = training?.certificationId === id;
        return (
          <Row
            key={id}
            label={label}
            detail={isBooked ? `Le ${formatDate(training.on)}, absent toute la journée` : description}
            value={
              obstacle === null ? (
                <button
                  type="button"
                  aria-label={`Former : ${label}`}
                  onClick={() => act((state, engine) => trainWorker(state, workerId, id, engine))}
                  className="min-h-11 rounded-md border border-[#9fb0aa] px-3 font-semibold text-accent"
                >
                  {formatMoney(toCents(cost))}
                </button>
              ) : isBooked ? (
                "Réservée"
              ) : (
                OBSTACLES[obstacle]
              )
            }
            tone={obstacle === "held" ? "accent" : "muted"}
          />
        );
      })}
    </>
  );
}
