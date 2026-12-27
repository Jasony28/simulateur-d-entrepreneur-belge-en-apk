import { useState } from "react";
import {
  assessCredit,
  creditRate,
  creditTerms,
  loanSchedule,
  type CreditCriterion,
  type CreditCriterionId,
} from "../../engine/banking";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { CreditProduct, Loan } from "../../types/game";
import { formatDate, formatDateWithYear, formatExactMoney, formatMoney, formatPercent, formatRate } from "../format";
import { useGame } from "../useGame";
import { AmountInput, Button, Segmented } from "./controls";
import { Empty, Row, Section, Sheet } from "./layout";

const PRODUCTS: Readonly<Record<CreditProduct, string>> = {
  investment: "Crédit d'investissement",
  vehicle: "Crédit véhicule",
  cash_credit: "Crédit de trésorerie",
  credit_line: "Ligne de crédit",
};

/** Un crédit de matériel se demande depuis la fiche du matériel, dans Contrats. */
const REQUESTABLE: readonly { readonly value: "cash_credit" | "credit_line"; readonly label: string }[] = [
  { value: "cash_credit", label: "Trésorerie" },
  { value: "credit_line", label: "Découvert autorisé" },
];

const formatAnnualRate = (rate: number): string => `${formatRate(rate * 100)} %`;

export function CreditSection() {
  const { game } = useGame();
  const [isRequesting, setIsRequesting] = useState(false);
  const [loanId, setLoanId] = useState<string | null>(null);
  const { creditApplication, overdraftLimit, overdraftInterest } = game.finances;
  const loans = game.loans.filter(({ outstanding }) => outstanding > 0);
  const selected = loans.find(({ id }) => id === loanId);

  return (
    <Section title="Crédits">
      <Row
        label="Découvert autorisé"
        detail={`Intérêts sur les jours en négatif : ${formatAnnualRate(creditRate("credit_line"))} par an`}
        value={formatMoney(overdraftLimit)}
        {...(overdraftInterest > 0 && { valueDetail: `${formatExactMoney(overdraftInterest)} ce mois-ci` })}
      />
      {loans.map((loan) => (
        <button
          key={loan.id}
          type="button"
          onClick={() => setLoanId(loan.id)}
          className="block w-full border-t border-line text-left active:bg-paper"
        >
          <Row
            label={PRODUCTS[loan.kind]}
            detail={`${formatExactMoney(loan.monthlyPayment)} par mois. Voir l'échéancier`}
            value={formatMoney(loan.outstanding)}
            valueDetail={loan.arrearsSince === null ? "restant dû" : "Mensualité impayée"}
            tone={loan.arrearsSince === null ? "normal" : "danger"}
          />
        </button>
      ))}
      {creditApplication !== null ? (
        <Row
          label={PRODUCTS[creditApplication.product]}
          detail={
            creditApplication.status === "pending"
              ? `Le comité répond le ${formatDate(creditApplication.decisionOn)}`
              : "Accordé : votre signature est attendue dans les alertes"
          }
          value={formatMoney(creditApplication.amount)}
          valueDetail="Demande en cours"
        />
      ) : (
        <Button variant="secondary" className="mt-2 mb-1 w-full" onClick={() => setIsRequesting(true)}>
          Demander un crédit
        </Button>
      )}
      {isRequesting && <CreditSheet onClose={() => setIsRequesting(false)} />}
      {selected !== undefined && <ScheduleSheet loan={selected} onClose={() => setLoanId(null)} />}
    </Section>
  );
}

function CreditSheet({ onClose }: { readonly onClose: () => void }) {
  const { game } = useGame();
  const requestCredit = useGameStore((state) => state.requestCredit);
  const limit = Math.round(game.finances.overdraftLimit / 100);
  const [product, setProduct] = useState<"cash_credit" | "credit_line">("cash_credit");
  const [amount, setAmount] = useState(10_000);
  const [months, setMonths] = useState(creditTerms("cash_credit")[1] ?? 0);
  const isLine = product === "credit_line";
  const request = { product, amount: toCents(amount), months: isLine ? 0 : months, assetTemplateId: null };
  const assessment = assessCredit(game, request);
  const isUseless = amount <= (isLine ? limit : 0);

  return (
    <Sheet
      title="Demander un crédit"
      subtitle="Le comité répond après quelques jours ouvrables"
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          disabled={isUseless}
          onClick={() => {
            requestCredit(request);
            onClose();
          }}
        >
          {isUseless && isLine ? "Demandez plus que votre limite actuelle" : "Déposer la demande"}
        </Button>
      }
    >
      <div className="grid gap-4">
        <Segmented label="Type de crédit" options={REQUESTABLE} value={product} onChange={setProduct} />
        <AmountInput
          label={isLine ? "Nouvelle limite de découvert" : "Montant"}
          value={amount}
          step={1000}
          onChange={setAmount}
        />
        {!isLine && (
          <Segmented
            label="Durée"
            options={creditTerms("cash_credit").map((term) => ({ value: String(term), label: `${term} mois` }))}
            value={String(months)}
            onChange={(value) => setMonths(Number(value))}
          />
        )}
      </div>
      <div className="mt-3">
        <Row label="Taux annuel" value={formatAnnualRate(creditRate(product))} />
        {!isLine && (
          <>
            <Row label="Mensualité, capital et intérêts" value={formatExactMoney(assessment.monthlyPayment)} />
            <Row label="Intérêts sur toute la durée" value={formatMoney(assessment.totalInterest)} />
          </>
        )}
      </div>
      <CreditCriteria criteria={assessment.criteria} />
    </Sheet>
  );
}

const CRITERIA: Readonly<Record<CreditCriterionId, string>> = {
  no_arrears: "Aucun paiement en retard",
  debt_ratio: "Taux d'endettement",
  repayment: "Capacité de remboursement",
  available_cash: "Argent réellement disponible",
};

function criterionDetail({ id, value, limit }: CreditCriterion): string {
  switch (id) {
    case "no_arrears":
      return "Dettes, mensualités et absence de PRJ";
    case "debt_ratio":
      return `${formatPercent(value)}, maximum ${formatPercent(limit)}`;
    case "repayment":
      return `${formatRate(value)} fois la charge, minimum ${formatRate(limit)}`;
    case "available_cash":
      return `${formatMoney(value)}, minimum ${formatMoney(limit)}`;
  }
}

/** Ce que le comité verrait aujourd'hui. */
export function CreditCriteria({ criteria }: { readonly criteria: readonly CreditCriterion[] }) {
  return (
    <div className="mt-4">
      <h3 className="text-[15px] font-bold">Avis probable de la banque aujourd'hui</h3>
      {criteria.map((criterion) => (
        <Row
          key={criterion.id}
          label={CRITERIA[criterion.id]}
          detail={criterionDetail(criterion)}
          value={criterion.isMet ? "Rempli" : "Insuffisant"}
          tone={criterion.isMet ? "accent" : "danger"}
        />
      ))}
    </div>
  );
}

function ScheduleSheet({ loan, onClose }: { readonly loan: Loan; readonly onClose: () => void }) {
  const lines = loanSchedule(loan);
  return (
    <Sheet
      title="Échéancier"
      subtitle={`${PRODUCTS[loan.kind]}, ${formatAnnualRate(loan.annualRate)} par an`}
      onClose={onClose}
    >
      <Row label="Emprunté" value={formatMoney(loan.principal)} />
      <Row label="Reste à rembourser" value={formatMoney(loan.outstanding)} />
      {loan.personalGuarantee && (
        <Row
          label="Caution personnelle"
          detail="En cas de faillite, vous payez le solde vous-même"
          value="Oui"
          tone="warn"
        />
      )}
      <table className="mt-3 w-full text-right text-sm">
        <thead>
          <tr className="border-b border-ink">
            <th className="py-1.5 text-left font-semibold">Date</th>
            <th className="font-semibold">Capital</th>
            <th className="font-semibold">Intérêts</th>
            <th className="font-semibold">Solde</th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 && (
            <tr>
              <td colSpan={4}>
                <Empty>Aucune mensualité.</Empty>
              </td>
            </tr>
          )}
          {lines.map(({ dueOn, principal, interest, outstanding }) => (
            <tr key={dueOn} className="border-b border-line">
              <td className="py-1.5 text-left">{formatDateWithYear(dueOn)}</td>
              <td>{formatMoney(principal)}</td>
              <td>{formatMoney(interest)}</td>
              <td>{formatMoney(outstanding)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Sheet>
  );
}
