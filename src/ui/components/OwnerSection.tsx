import { useState } from "react";
import { lifestyle } from "../../data/life";
import { isExhausted, isOwnerOff } from "../../engine/life";
import { dividendCapacity, purchaseObstacle, type PurchaseObstacle } from "../../engine/personal";
import { useGameStore } from "../../store/gameStore";
import type { LifestyleItem } from "../../types/game";
import { formatDate, formatExactMoney, formatMoney, formatPercent } from "../format";
import { useGame } from "../useGame";
import { AmountInput, Button, Segmented } from "./controls";
import { Meter, Row, Section, Sheet } from "./layout";

/** Énergie et argent privé, séparés de l'argent de l'entreprise. */
export function OwnerSection() {
  const { game } = useGame();
  const [isOpen, setIsOpen] = useState(false);
  const { energy, offUntil, personal } = game.life;
  const isTired = isExhausted(game);
  return (
    <Section title="Vous">
      <div className="pb-2.5">
        <div className="flex justify-between gap-4 text-[15px]">
          <span>Énergie</span>
          <span className={`font-semibold ${isTired ? "text-danger" : ""}`}>{Math.round(energy)} / 100</span>
        </div>
        <p className="mb-2 text-sm leading-snug text-muted">
          {isOwnerOff(game, game.currentDate) && offUntil !== null
            ? `En repos jusqu'au ${formatDate(offUntil)}. Votre équipe continue sans vous.`
            : isTired
              ? "Surmenage : vous négociez moins bien et vous oubliez des choses."
              : "Baisse quand vous manquez de bras, remonte au repos."}
        </p>
        <Meter value={energy / 100} isAlert={isTired} />
      </div>
      <Row label="Épargne privée" detail="Votre argent, pas celui de l'entreprise" value={formatMoney(personal.savings)} />
      <Button variant="secondary" className="my-2 w-full" onClick={() => setIsOpen(true)}>
        Repos et argent privé
      </Button>
      {isOpen && <OwnerSheet onClose={() => setIsOpen(false)} />}
    </Section>
  );
}

const OBSTACLES: Readonly<Record<PurchaseObstacle, string>> = {
  owned: "Déjà à vous",
  cooldown: "Pas si vite",
  savings: "Épargne insuffisante",
  off: "Vous êtes déjà en repos",
};

export function OwnerSheet({ onClose }: { readonly onClose: () => void }) {
  const [view, setView] = useState<"shop" | "money">("shop");
  return (
    <Sheet title="Votre vie privée" onClose={onClose}>
      <Segmented
        label="Afficher"
        options={[
          { value: "shop", label: "Repos et projets" },
          { value: "money", label: "Argent privé" },
        ]}
        value={view}
        onChange={setView}
      />
      <div className="mt-4">{view === "shop" ? <Shop /> : <PrivateMoney />}</div>
    </Sheet>
  );
}

function Shop() {
  const { game } = useGame();
  return (
    <>
      <Row label="Épargne privée" value={formatMoney(game.life.personal.savings)} />
      {lifestyle.items.map((item) => (
        <ShopItem key={item.id} item={item} />
      ))}
    </>
  );
}

function ShopItem({ item }: { readonly item: LifestyleItem }) {
  const { game } = useGame();
  const buyLifestyle = useGameStore((state) => state.buyLifestyle);
  const obstacle = purchaseObstacle(game, item);
  const effects = [`énergie +${item.energy}`, ...(item.daysOff > 0 ? [`${item.daysOff} jour${item.daysOff > 1 ? "s" : ""} sans vous`] : [])];
  return (
    <div className="border-t border-line py-3">
      <div className="flex justify-between gap-4 text-[15px] leading-snug font-semibold">
        <span>{item.label}</span>
        <span className="shrink-0">{item.price === 0 ? "Gratuit" : formatMoney(item.price * 100)}</span>
      </div>
      <p className="text-sm leading-snug text-muted">
        {item.description} Effet : {effects.join(", ")}.
      </p>
      <Button variant="secondary" className="mt-2 w-full" disabled={obstacle !== null} onClick={() => buyLifestyle(item.id)}>
        {obstacle === null ? (item.price === 0 ? "Prendre" : "Payer avec mon épargne") : OBSTACLES[obstacle]}
      </Button>
    </div>
  );
}

const SHOWN_MOVEMENTS = 10;

function PrivateMoney() {
  const { game } = useGame();
  const injectSavings = useGameStore((state) => state.injectSavings);
  const [amount, setAmount] = useState(0);
  const { savings, cushion, undeclaredCash, movements } = game.life.personal;
  const isPossible = amount > 0 && amount * 100 <= savings + cushion && game.company.status !== "bankrupt";
  return (
    <>
      <Row label="Épargne" value={formatMoney(savings)} />
      {cushion > 0 && <Row label="Coussin de sécurité" value={formatMoney(cushion)} />}
      {undeclaredCash > 0 && (
        <Row label="Enveloppe de liquide" detail="Non déclarée. Paie vos courses, rien d'autre." value={formatMoney(undeclaredCash)} tone="warn" />
      )}
      <div className="my-4 grid gap-3">
        <AmountInput label="Apporter à l'entreprise" hint="Un apport n'est pas un revenu : il ne change pas le bénéfice." value={amount} step={500} onChange={setAmount} />
        <Button
          disabled={!isPossible}
          onClick={() => {
            injectSavings(amount * 100);
            setAmount(0);
          }}
        >
          Verser sur le compte de l'entreprise
        </Button>
      </div>
      <h3 className="text-[15px] font-bold">Derniers mouvements</h3>
      {movements.length === 0 && <p className="py-2 text-[15px] text-muted">Aucun mouvement pour l'instant.</p>}
      {[...movements].reverse().slice(0, SHOWN_MOVEMENTS).map((movement, index) => (
        <Row key={index} label={movement.label} detail={formatDate(movement.date)} value={formatMoney(movement.amount)} />
      ))}
    </>
  );
}

/** Dividende de SRL ; rien pour les autres formes. */
export function DividendSection() {
  const { game, config } = useGame();
  const [isOpen, setIsOpen] = useState(false);
  const capacity = dividendCapacity(game, config);
  if (capacity === null) return null;
  return (
    <Section title="Dividende">
      <Row
        label="Montant distribuable"
        detail={
          game.finances.closedFiscalYears.length === 0
            ? "Possible après la clôture d'un premier exercice."
            : "Le plus petit des deux tests légaux."
        }
        value={formatMoney(capacity.maximum)}
      />
      <Button variant="secondary" className="my-2 w-full" disabled={capacity.maximum <= 0} onClick={() => setIsOpen(true)}>
        Distribuer un dividende
      </Button>
      {isOpen && <DividendSheet onClose={() => setIsOpen(false)} />}
    </Section>
  );
}

function DividendSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const payDividend = useGameStore((state) => state.payDividend);
  const [amount, setAmount] = useState(0);
  const capacity = dividendCapacity(game, config);
  if (capacity === null) return null;
  const gross = amount * 100;
  const withheld = Math.round(gross * capacity.withholdingRate);
  return (
    <Sheet
      title="Distribuer un dividende"
      onClose={onClose}
      footer={
        <Button
          className="w-full"
          disabled={gross <= 0 || gross > capacity.maximum}
          onClick={() => {
            payDividend(gross);
            onClose();
          }}
        >
          Verser le dividende
        </Button>
      }
    >
      <Row label="Test d'actif net" detail="Bénéfices clôturés et non distribués" value={formatMoney(capacity.byNetAssets)} />
      <Row
        label="Test de liquidité"
        detail={`Reste après les dettes connues sur ${config.law.dividends.liquidityTestMonths.value} mois`}
        value={formatMoney(capacity.byLiquidity)}
      />
      <Row isTotal label="Maximum" value={formatMoney(capacity.maximum)} />
      <div className="my-4">
        <AmountInput label="Dividende brut" value={amount} step={1000} onChange={setAmount} />
      </div>
      <Row
        label={`Précompte mobilier ${formatPercent(capacity.withholdingRate)}`}
        detail={`À verser dans les ${config.law.dividends.withholdingDueDays.value} jours`}
        value={formatExactMoney(withheld)}
      />
      <Row isTotal label="Net pour vous" value={formatExactMoney(gross - withheld)} />
    </Sheet>
  );
}
