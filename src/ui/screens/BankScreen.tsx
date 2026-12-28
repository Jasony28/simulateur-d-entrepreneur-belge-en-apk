import { useState } from "react";
import { forecastCash, upcomingDeadlines, type OverdraftRiskLevel } from "../../engine/forecast";
import { toCents } from "../../engine/money";
import { reserveBreakdown } from "../../engine/state";
import { useGameStore } from "../../store/gameStore";
import { YearEndSection } from "../cleaning/YearEndSection";
import { AmountInput, Button } from "../components/controls";
import { CreditSection } from "../components/CreditSection";
import { OverdueDebts, ReorganisationSection } from "../components/CrisisSections";
import { FinanceSection } from "../charts/FinanceSection";
import { HistoryButton } from "../components/History";
import { DividendSection } from "../components/OwnerSection";
import { Empty, Row, Section, Sheet, Tag } from "../components/layout";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney } from "../format";
import { useGame } from "../useGame";

const MAX_MOVEMENTS = 15;

const RISKS: Readonly<Record<OverdraftRiskLevel, { readonly label: string; readonly tone: "accent" | "warn" | "danger" }>> = {
  low: { label: "Faible", tone: "accent" },
  medium: { label: "À surveiller", tone: "warn" },
  high: { label: "Élevé", tone: "danger" },
};

export function BankScreen() {
  const { game, config } = useGame();
  const [isEditingDraw, setIsEditingDraw] = useState(false);
  const { finances, company } = game;
  const reserve = reserveBreakdown(game);
  const forecast = forecastCash(game, config);
  const risk = RISKS[forecast.risk];
  const movements = game.ledger.slice(-MAX_MOVEMENTS).reverse();
  const drawLabel = company.legalForm === "srl" ? "Rémunération brute du dirigeant" : "Prélèvement privé";

  return (
    <>
      <Section title="Risque de découvert" aside={<Tag tone={risk.tone}>{risk.label}</Tag>}>
        <Row
          label="Solde le plus bas d'ici 45 jours"
          detail="Si les clients paient à l'échéance"
          value={formatMoney(forecast.lowestBalance)}
          valueDetail={formatDate(forecast.lowestOn)}
          tone={risk.tone === "accent" ? "normal" : risk.tone}
        />
      </Section>

      <OverdueDebts />
      <ReorganisationSection />
      <CreditSection />
      <FinanceSection />

      <Section title="Réserve à ne pas dépenser">
        <Row label="TVA à reverser" value={formatMoney(reserve.vat)} />
        <Row label="Précompte professionnel" value={formatMoney(reserve.withholdingTax)} />
        <Row label="ONSS et vacances annuelles" value={formatMoney(reserve.socialSecurity)} />
        <Row label="Cotisations sociales du dirigeant" value={formatMoney(reserve.selfEmployedContributions)} />
        <Row label="Impôt sur le bénéfice" value={formatMoney(reserve.incomeTax)} />
        <Row isTotal label="Total réservé" value={formatMoney(finances.taxReserve)} />
      </Section>

      <YearEndSection />

      <Section title="Prochaines échéances">
        {upcomingDeadlines(game, config).map((deadline) => (
          <Row
            key={`${deadline.label}-${deadline.dueOn}-${deadline.amount}`}
            label={deadline.label}
            detail={deadline.isEstimate ? "Estimation à ce jour" : undefined}
            value={formatMoney(deadline.amount)}
            valueDetail={deadline.isOverdue ? `En retard, ${formatDate(deadline.dueOn)}` : formatDateWithYear(deadline.dueOn)}
            tone={deadline.isOverdue ? "danger" : "normal"}
          />
        ))}
      </Section>

      <Section title={drawLabel}>
        <Row
          label="Montant mensuel"
          detail={company.legalForm === "srl" ? "Soumis au précompte professionnel" : "Ce n'est pas une charge de l'entreprise"}
          value={formatMoney(company.ownerMonthlyDraw)}
        />
        <Button variant="secondary" className="mb-2 w-full" onClick={() => setIsEditingDraw(true)}>
          Modifier
        </Button>
      </Section>

      <DividendSection />

      <Section title="Derniers mouvements">
        {movements.length === 0 && <Empty>Aucun mouvement.</Empty>}
        {movements.map((entry, index) => (
          <Row
            key={`${entry.date}-${index}`}
            label={entry.label}
            detail={formatDate(entry.date)}
            value={formatExactMoney(entry.amount)}
            tone={entry.amount > 0 ? "accent" : "normal"}
          />
        ))}
        <HistoryButton topic="money" />
      </Section>

      {isEditingDraw && (
        <DrawSheet label={drawLabel} current={company.ownerMonthlyDraw} onClose={() => setIsEditingDraw(false)} />
      )}
    </>
  );
}

interface DrawSheetProps {
  readonly label: string;
  readonly current: number;
  readonly onClose: () => void;
}

function DrawSheet({ label, current, onClose }: DrawSheetProps) {
  const setOwnerDraw = useGameStore((state) => state.setOwnerDraw);
  const [amount, setAmount] = useState(Math.round(current / 100));
  return (
    <Sheet
      title={label}
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          disabled={toCents(amount) === current}
          onClick={() => {
            setOwnerDraw(toCents(amount));
            onClose();
          }}
        >
          Enregistrer
        </Button>
      }
    >
      <AmountInput label="Montant par mois" hint="Versé le dernier jour du mois." value={amount} step={100} onChange={setAmount} />
    </Sheet>
  );
}
