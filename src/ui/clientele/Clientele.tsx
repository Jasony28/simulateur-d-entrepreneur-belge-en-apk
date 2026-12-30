import { useState, type ReactNode } from "react";
import { adObstacle, adTemplates, advertisingDemand, averageRating, ratingDemand, runningAd, startAd, stopAd, type AdObstacle } from "../../engine/advertising";
import { callableOn, callCustomer, callEnergy, canCall, canReply, gestureCost, happyContacts, openComplaints, replies, replyToReview, serviceLabelOf, urgentComplaint } from "../../engine/clientele";
import { workload } from "../../engine/contracts";
import { toCents } from "../../engine/money";
import { useGameStore } from "../../store/gameStore";
import type { Review } from "../../types/clientele";
import { Button } from "../components/controls";
import { Empty, Section, Sheet, Tag } from "../components/layout";
import { formatDate, formatDateWithYear, formatMoney, formatPercent, formatRate } from "../format";
import { Avatar } from "../scene/Avatar";
import { useGame } from "../useGame";

type Panel = "reviews" | "ads" | "contacts";
const signed = (rate: number): string => `${rate >= 0 ? "+" : "−"}${formatPercent(Math.abs(rate))}`;
const count = (value: number, one: string, many: string): string => `${value} ${value > 1 ? many : one}`;

const STAR = "M10 1.800l2.500 5.200 5.700.8-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.8z";

/** Note en étoiles, toujours lisible en chiffres pour un lecteur d'écran. */
function Stars({ value, size = 16 }: { readonly value: number; readonly size?: number }) {
  return (
    <span role="img" aria-label={`${formatRate(value)} étoiles sur 5`} className="inline-flex gap-0.5 align-[-2px]">
      {[1, 2, 3, 4, 5].map((rank) => (
        <svg key={rank} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
          <path d={STAR} fill={rank <= Math.round(value) ? "#b97a00" : "#d6dedb"} />
        </svg>
      ))}
    </span>
  );
}

/** Avis, publicité et anciens clients, dans Contrats. */
export function ClienteleSection() {
  const { game } = useGame();
  const [panel, setPanel] = useState<Panel | null>(null);
  const rating = averageRating(game);
  const { ads, reviews } = game.clientele;
  const complaints = openComplaints(game).length;
  const contacts = happyContacts(game);
  const reachable = contacts.filter((contact) => canCall(game, contact)).length;
  const close = (): void => setPanel(null);
  return (
    <Section title="Clientèle" aside={rating === null ? undefined : <Rating value={rating} />}>
      <Entry
        title="Publicité"
        detail={ads.length === 0 ? "Aucune. Les clients vous trouvent par hasard." : `${count(ads.length, "en cours", "en cours")}, demandes ${signed(advertisingDemand(game) - 1)}`}
        action={ads.length === 0 ? "Se faire connaître" : "Gérer"}
        onClick={() => setPanel("ads")}
      />
      <Entry
        title="Avis en ligne"
        detail={reviews.length === 0 ? "Les premiers arriveront avec les premières livraisons." : complaints > 0 ? `${count(complaints, "critique", "critiques")} sans réponse` : count(reviews.length, "avis, rien à régler", "avis, rien à régler")}
        action="Lire"
        isAlert={complaints > 0}
        onClick={() => setPanel("reviews")}
      />
      <Entry
        title="Anciens clients"
        detail={contacts.length === 0 ? "Un client content peut revenir. Il faut d'abord un client content." : `${count(contacts.length, "client content", "clients contents")}, ${reachable} à rappeler`}
        action="Voir"
        onClick={() => setPanel("contacts")}
      />
      {panel === "ads" && <AdsSheet onClose={close} />}
      {panel === "reviews" && <ReviewsSheet onClose={close} />}
      {panel === "contacts" && <ContactsSheet onClose={close} />}
    </Section>
  );
}

const Rating = ({ value }: { readonly value: number }) => (
  <span className="whitespace-nowrap">
    <Stars value={value} /> <span className="font-semibold text-ink">{formatRate(value)}</span>
  </span>
);

interface EntryProps {
  readonly title: string;
  readonly detail: ReactNode;
  readonly action: string;
  readonly isAlert?: boolean;
  readonly onClick: () => void;
}

function Entry({ title, detail, action, isAlert = false, onClick }: EntryProps) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center justify-between gap-3 border-t border-line py-2 text-left first:border-t-0 active:bg-paper">
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className={`block text-sm leading-snug ${isAlert ? "text-danger" : "text-muted"}`}>{detail}</span>
      </span>
      <span className="shrink-0 text-sm font-semibold text-accent">{action}</span>
    </button>
  );
}

const AD_OBSTACLES: Readonly<Record<Exclude<AdObstacle, "running">, string>> = {
  vehicle: "Il vous faut d'abord un véhicule",
  cash: "Pas assez d'argent en banque",
};

function AdsSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  const fromReviews = ratingDemand(game);
  const { weeklyCapacityHours, weeklyCommittedHours } = workload(game, config);
  const isFull = weeklyCommittedHours >= weeklyCapacityHours * 0.95;
  return (
    <Sheet title="Publicité" subtitle={`Demandes de devis : ${signed(advertisingDemand(game) - 1)}`} onClose={onClose}>
      {isFull && (
        <p className="mb-3 rounded-md bg-warn-soft px-3.5 py-3 text-[15px] leading-snug text-warn">
          Votre agenda est déjà plein : plus de demandes n'apporteront rien de plus, sauf si vous montez vos prix ou engagez.
        </p>
      )}
      <p className="mb-3 text-[15px] leading-snug text-muted">
        Plus de demandes permet de choisir, et de demander plus cher.
        {runningAd(game, "website") !== undefined && ` Vos avis, visibles sur le site, comptent pour ${signed(fromReviews)}.`}
      </p>
      <ul className="grid gap-2.5">
        {adTemplates.map((ad) => {
          const { id, title, description, setup, monthly, demand, trust, reputation, days } = ad;
          const running = runningAd(game, id);
          const obstacle = adObstacle(game, ad, config);
          const price = [setup > 0 ? formatMoney(toCents(setup)) : null, monthly > 0 ? `${formatMoney(toCents(monthly))}/mois` : null].filter((part) => part !== null).join(", puis ");
          return (
            <li key={id} className={`rounded-md border px-3.5 py-3 ${running === undefined ? "border-line" : "border-accent bg-accent-soft"}`}>
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-[15px] font-bold">{title}</span>
                <span className="shrink-0 text-sm font-semibold text-accent">{signed(demand)} de demandes</span>
              </p>
              <p className="mt-0.5 text-sm leading-snug text-muted">{description}</p>
              <p className="mt-1.5 text-sm font-semibold">
                {price} HTVA{days === null ? "" : `, ${days} jours`}
                {trust > 0 && `, chances d'accord ${signed(trust)}`}
                {reputation > 0 && `, réputation +${reputation}`}
              </p>
              {running === undefined ? (
                <Button className="mt-2 w-full" variant="secondary" disabled={obstacle !== null} onClick={() => act((state, engine) => startAd(state, id, engine))}>
                  {obstacle === null || obstacle === "running" ? "Lancer" : AD_OBSTACLES[obstacle]}
                </Button>
              ) : monthly > 0 ? (
                <Button className="mt-2 w-full" variant="secondary" onClick={() => act((state) => stopAd(state, id))}>
                  Arrêter l'abonnement
                </Button>
              ) : (
                <p className="mt-2">
                  <Tag tone="accent">{running.until === null ? "En place" : `Jusqu'au ${formatDateWithYear(running.until)}`}</Tag>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

function ReviewsSheet({ onClose }: { readonly onClose: () => void }) {
  const { game } = useGame();
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const rating = averageRating(game);
  const reviews = [...game.clientele.reviews].reverse();
  const answering = reviews.find(({ id }) => id === answeringId);
  if (answering !== undefined) return <ReplySheet review={answering} onClose={() => setAnsweringId(null)} />;
  return (
    <Sheet title="Avis en ligne" subtitle={rating === null ? "Aucun avis" : `${formatRate(rating)} sur 5, moyenne des douze derniers`} onClose={onClose}>
      {reviews.length === 0 && <Empty>Personne n'a encore rien écrit. Profitez du silence.</Empty>}
      {reviews.length > 0 && runningAd(game, "website") === undefined && (
        <p className="mb-2 text-sm leading-snug text-muted">Sans site web, peu de gens les lisent : ils ne changent pas vos demandes.</p>
      )}
      <ul>
        {reviews.map((review) => (
          <li key={review.id} className="flex gap-3 border-t border-line py-3 first:border-t-0">
            <Avatar name={review.customerName} mood={review.stars >= 4 ? "happy" : review.stars < 3 ? "cross" : "calm"} />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] leading-snug font-semibold">{review.customerName}</p>
              <p className="text-sm text-muted">
                <Stars value={review.stars} size={14} /> {formatDate(review.on)}
              </p>
              <p className="mt-1 text-[15px] leading-snug">{review.text}</p>
              {review.reply !== null && <p className="mt-1.5 border-l-2 border-line pl-2.5 text-sm leading-snug text-muted">{review.reply.outcome}</p>}
              {review.reply === null && review.stars < 4 && (
                <button type="button" onClick={() => setAnsweringId(review.id)} className="min-h-11 text-[15px] font-semibold text-accent">
                  Répondre
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function ReplySheet({ review, onClose }: { readonly review: Review; readonly onClose: () => void }) {
  const { game } = useGame();
  const act = useGameStore((state) => state.act);
  const { customerName, stars, text, reply } = review;
  return (
    <Sheet
      title={reply === null ? "Que répondre ?" : "C'est publié"}
      subtitle={customerName}
      onClose={onClose}
      footer={
        reply === null ? undefined : (
          <Button className="w-full" onClick={onClose}>
            Retour aux avis
          </Button>
        )
      }
    >
      <div className="flex items-start gap-3">
        <Avatar name={customerName} size={56} mood={stars >= 4 ? "happy" : "cross"} />
        <div className="min-w-0 flex-1">
          <Stars value={stars} />
          <p className="mt-1 text-base leading-relaxed">{reply === null ? text : reply.outcome}</p>
        </div>
      </div>
      {reply === null && (
        <div className="mt-4 grid gap-2">
          {replies.map(({ id, label, detail }) => (
            <button
              key={id}
              type="button"
              disabled={!canReply(game, review, id)}
              onClick={() => act((state, engine) => replyToReview(state, review.id, id, engine))}
              className="min-h-14 w-full rounded-md border border-[#9fb0aa] px-3 py-2 text-left active:bg-accent-soft disabled:border-line disabled:bg-paper disabled:text-muted"
            >
              <span className="block text-[15px] font-semibold">{label}</span>
              <span className="block text-sm leading-snug text-muted">
                {detail}
                {id === "gesture" && `, pour ${formatMoney(gestureCost(review))}`}
              </span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function ContactsSheet({ onClose }: { readonly onClose: () => void }) {
  const { game, config } = useGame();
  const act = useGameStore((state) => state.act);
  // La réponse n'est montrée que pour un appel passé depuis ce panneau.
  const [hasCalled, setHasCalled] = useState(false);
  const { lastCall } = game.clientele;
  const contacts = happyContacts(game);
  return (
    <Sheet title="Anciens clients" subtitle="Un client content signe plus facilement" onClose={onClose}>
      {hasCalled && lastCall !== null && (
        <p role="status" className={`mb-3 rounded-md px-3.5 py-3 text-[15px] leading-snug ${lastCall.isInterested ? "bg-accent-soft text-accent" : "bg-paper"}`}>
          <span className="block font-bold">{lastCall.name}</span>
          {lastCall.text}
        </p>
      )}
      {contacts.length === 0 && <Empty>Livrez à l'heure et sans reprise : les clients contents apparaîtront ici.</Empty>}
      <ul>
        {contacts.map((contact) => {
          const { customer, stars, servedOn } = contact;
          const isFree = callableOn(contact) <= game.currentDate;
          return (
            <li key={customer.id} className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
              <Avatar name={customer.name} mood="happy" />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-snug font-semibold">{customer.name}</p>
                <p className="text-sm leading-snug text-muted">
                  <Stars value={stars} size={13} />
                  <span className="block">
                    {serviceLabelOf(contact, config)}
                  </span>
                  <span className="block">Depuis le {formatDateWithYear(servedOn)}
                  </span>
                </p>
              </div>
              {isFree ? (
                <Button
                  className="shrink-0"
                  variant="secondary"
                  disabled={!canCall(game, contact)}
                  onClick={() => {
                    act((state, engine) => callCustomer(state, customer.id, engine));
                    setHasCalled(true);
                  }}
                >
                  Appeler
                </Button>
              ) : (
                <span className="shrink-0 text-right text-sm text-muted">
                  Dès le
                  <span className="block">{formatDate(callableOn(contact))}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {contacts.length > 0 && <p className="mt-2 text-sm text-muted">Chaque appel coûte {callEnergy} points d'énergie.</p>}
    </Sheet>
  );
}

/** Sur l'accueil : une critique récente attend une réponse. */
export function ComplaintNotice() {
  const { game } = useGame();
  const setTab = useGameStore((state) => state.setTab);
  const review = urgentComplaint(game);
  if (review === undefined) return null;
  return (
    <Section title="Un avis vient de tomber" aside={<Stars value={review.stars} />}>
      <div className="flex items-start gap-3">
        <Avatar name={review.customerName} mood="cross" />
        <p className="min-w-0 flex-1 text-[15px] leading-snug">
          <span className="block font-semibold">{review.customerName}</span>
          {review.text}
        </p>
      </div>
      <button type="button" onClick={() => setTab("contracts")} className="min-h-11 text-[15px] font-semibold text-accent">
        Répondre dans Contrats
      </button>
    </Section>
  );
}
