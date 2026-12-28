import { yearEndProvision } from "../../engine/cleaning";
import { depositsHeld } from "../../engine/cleaning/tenders";
import { Row, Section } from "../components/layout";
import { formatMoney } from "../format";
import { Note, useCleaning } from "./parts";

/** Primes à venir et argent bloqué, à côté de la réserve : rien n'est retiré du disponible sans le dire. */
export function YearEndSection() {
  const context = useCleaning();
  if (context === null) return null;
  const { game, config } = context;
  const provision = yearEndProvision(game, config);
  if (provision === null) return null;
  const deposits = depositsHeld(game);
  return (
    <Section title="Primes de fin d'année" aside="CP 121">
      <Row
        label="Prime du secteur acquise"
        detail={provision.isPaidByFund ? "Versée en décembre par le fonds social. Vos cotisations la financent déjà." : "À votre charge en décembre"}
        value={formatMoney(provision.sectorBonus)}
      />
      <Row label="À mettre de côté chaque mois" detail="Fidélité et éco-chèques accordés par vous" value={formatMoney(provision.monthlyAdvice)} />
      <Row
        isTotal
        label="Devrait déjà être de côté"
        value={formatMoney(provision.recommended)}
        tone={provision.recommended > Math.max(0, game.finances.availableCash) ? "danger" : "normal"}
      />
      {provision.recommended > 0 && <Note>Conseil hors réserve : cette somme se trouve encore dans votre disponible.</Note>}
      {deposits > 0 && <Row label="Cautionnements bloqués" detail="Déjà sortis du compte, rendus à la fin des marchés" value={formatMoney(deposits)} />}
    </Section>
  );
}
