/** Publicité choisie par le joueur et note moyenne des avis : ce qui amène plus ou moins de demandes. */
import { clienteleConfig } from "../data/clientele";
import type { GameState, Rate } from "../types/game";
import type { AdId, AdTemplate, Clientele, RunningAd } from "../types/clientele";
import { vatOn } from "./belgianTax";
import { addDays, isMonthEnd } from "./calendar";
import { toCents } from "./money";
import { buyOnCredit, canAfford, changeReputation, refreshCashPosition, type EngineConfig } from "./state";

const RATED_REVIEWS = 12;
const MINIMUM_REVIEWS = 3;
/** Une note de 4 est neutre : les gens lisent surtout les mauvaises. */
const NEUTRAL_RATING = 4;
const DEMAND_PER_STAR: Rate = 0.1;

export const adTemplates = clienteleConfig.ads;

export const updateClientele = (state: GameState, changes: Partial<Clientele>): GameState => ({
  ...state,
  clientele: { ...state.clientele, ...changes },
});

export const runningAd = ({ clientele }: GameState, id: AdId): RunningAd | undefined => clientele.ads.find((ad) => ad.id === id);

/** Moyenne des derniers avis ; null sans avis. */
export function averageRating({ clientele }: Pick<GameState, "clientele">): number | null {
  const recent = clientele.reviews.slice(-RATED_REVIEWS);
  return recent.length === 0 ? null : recent.reduce((total, { stars }) => total + stars, 0) / recent.length;
}

/** Effet des avis sur les demandes : seulement quand un site les met en avant. */
export function ratingDemand(state: GameState): Rate {
  const rating = averageRating(state);
  if (rating === null || state.clientele.reviews.length < MINIMUM_REVIEWS || runningAd(state, "website") === undefined) return 0;
  return (rating - NEUTRAL_RATING) * DEMAND_PER_STAR;
}

/** Multiplie les demandes de devis ; 1 sans publicité. */
export const advertisingDemand = (state: GameState): number =>
  Math.max(0.6, 1 + adTemplates.reduce((total, { id, demand }) => total + (runningAd(state, id) === undefined ? 0 : demand), 0) + ratingDemand(state));

/** S'ajoute aux chances d'accord sur un devis ; 0 sans publicité. */
export const advertisingTrust = (state: GameState): Rate =>
  adTemplates.reduce((total, { id, trust }) => total + (runningAd(state, id) === undefined ? 0 : trust), 0);

export type AdObstacle = "running" | "vehicle" | "cash";

export function adObstacle(state: GameState, ad: AdTemplate, config: EngineConfig): AdObstacle | null {
  if (runningAd(state, ad.id) !== undefined) return "running";
  if (ad.needsVehicle && !state.assets.some(({ kind }) => kind === "vehicle")) return "vehicle";
  const net = toCents(ad.setup + ad.monthly);
  return canAfford(state, net + vatOn(net, "standard_21", config.law)) ? null : "cash";
}

/** Action du joueur : lance une publicité ; la mise en place se paie aujourd'hui. */
export function startAd(state: GameState, id: AdId, config: EngineConfig): GameState {
  const ad = adTemplates.find((item) => item.id === id);
  if (ad === undefined || adObstacle(state, ad, config) !== null) return state;
  const { currentDate } = state;
  const paid = buyOnCredit(state, { label: ad.title, net: toCents(ad.setup), hasVat: true, dueOn: currentDate }, config.law);
  const until = ad.days === null ? null : addDays(currentDate, ad.days);
  const known = ad.reputation === 0 ? paid : changeReputation(paid, ad.reputation);
  return refreshCashPosition(updateClientele(known, { ads: [...state.clientele.ads, { id, startedOn: currentDate, until }] }));
}

/** Action du joueur : arrête un abonnement publicitaire. Le mois en cours n'est pas facturé. */
export function stopAd(state: GameState, id: AdId): GameState {
  const ads = state.clientele.ads.filter((ad) => ad.id !== id);
  return ads.length === state.clientele.ads.length ? state : updateClientele(state, { ads });
}

/** Chaque jour : campagnes terminées ; en fin de mois, abonnements facturés. */
export function runAds(state: GameState, { law }: EngineConfig): GameState {
  const { currentDate, clientele } = state;
  const ads = clientele.ads.filter(({ until }) => until === null || until >= currentDate);
  const current = ads.length === clientele.ads.length ? state : updateClientele(state, { ads });
  if (!isMonthEnd(currentDate)) return current;
  return adTemplates
    .filter(({ id, monthly }) => monthly > 0 && runningAd(current, id) !== undefined)
    .reduce((next, { title, monthly }) => buyOnCredit(next, { label: title, net: toCents(monthly), hasVat: true, dueOn: currentDate }, law), current);
}
