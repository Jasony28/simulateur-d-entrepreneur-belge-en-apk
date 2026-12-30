/**
 * Sons locaux, pré-générés : aucun appel réseau. Pour ajouter une voix, déposer le MP3 dans
 * public/audio/voices/ sous le nom `<id>.mp3` puis ajouter l'entrée ici.
 */
import type { CallerRole, VoicemailTrigger } from "../types/game";

export interface SfxEntry {
  readonly path: string;
}

export interface VoiceEntry {
  readonly path: string;
  readonly callerRole: CallerRole;
  readonly callerLabel: string;
  readonly transcript: string;
}

const sfx = (id: string): SfxEntry => ({ path: `/audio/sfx/${id}.mp3` });

const voice = (id: string, callerRole: CallerRole, callerLabel: string, transcript: string): VoiceEntry => ({
  path: `/audio/voices/${id}.mp3`,
  callerRole,
  callerLabel,
  transcript,
});

export const sfxManifest = {
  sfx_wire_in: sfx("sfx_wire_in"),
  sfx_quote_signed: sfx("sfx_quote_signed"),
  sfx_bank_alert: sfx("sfx_bank_alert"),
  sfx_notification: sfx("sfx_notification"),
  sfx_error: sfx("sfx_error"),
  sfx_click: sfx("sfx_click"),
  sfx_level: sfx("sfx_level"),
  sfx_win: sfx("sfx_win"),
  sfx_lose: sfx("sfx_lose"),
} as const satisfies Record<string, SfxEntry>;

export const voiceManifest = {
  voice_banker_overdraft_01: voice(
    "voice_banker_overdraft_01",
    "banker",
    "Conseiller bancaire",
    "Bonjour, c'est votre conseiller bancaire. Votre compte professionnel vient de passer sous la limite de découvert autorisée. Sans régularisation sous 48 heures, les paiements automatiques risquent d'être bloqués. Rappelez-moi vite.",
  ),
  voice_banker_loan_refused_01: voice(
    "voice_banker_loan_refused_01",
    "banker",
    "Conseiller bancaire",
    "Rebonjour. Le comité de crédit vient de rendre son avis : nous ne pouvons malheureusement pas suivre sur votre demande de financement. Vos ratios d'endettement et votre trésorerie libre sont trop tendus pour le moment.",
  ),
  voice_banker_loan_approved_01: voice(
    "voice_banker_loan_approved_01",
    "banker",
    "Conseiller bancaire",
    "Bonjour, bonne nouvelle : votre dossier de financement est passé en comité. Il ne manque plus que votre signature pour débloquer les fonds sur le compte de la société.",
  ),
  voice_accountant_unpaid_debt_01: voice(
    "voice_accountant_unpaid_debt_01",
    "accountant",
    "Comptable",
    "C'est ton comptable. Une mise en demeure vient d'arriver pour une dette impayée. Avec les intérêts de retard qui courent, appelle-moi aujourd'hui qu'on négocie un plan d'apurement avant le contentieux.",
  ),
  voice_accountant_bankruptcy_risk_01: voice(
    "voice_accountant_bankruptcy_risk_01",
    "accountant",
    "Comptable",
    "Je vais être franc : au rythme actuel, tu risques la cessation de paiement dans quelques semaines. Pour éviter une citation en faillite, il faut envisager une PRJ dès maintenant.",
  ),
  voice_accountant_vat_deadline_01: voice(
    "voice_accountant_vat_deadline_01",
    "accountant",
    "Comptable",
    "Petit rappel rapide : la déclaration TVA approche. Assure-toi que la réserve est bien bloquée sur le compte pour éviter toute amende de retard.",
  ),
  voice_accountant_indexation_01: voice(
    "voice_accountant_indexation_01",
    "accountant",
    "Comptable",
    "J'ai recalculé tes prévisions suite à l'indexation salariale. Ta masse salariale augmente dès le mois prochain : pense à adapter tes tarifs sur les prochains devis.",
  ),
  voice_onss_inspection_01: voice(
    "voice_onss_inspection_01",
    "social_inspector",
    "Inspecteur ONSS",
    "Service d'inspection sociale ONSS. Nous effectuons un contrôle de conformité. Merci de préparer immédiatement le registre des présences, les contrats et les attestations Dimona.",
  ),
  voice_onss_dimona_missing_01: voice(
    "voice_onss_dimona_missing_01",
    "social_inspector",
    "Inspecteur ONSS",
    "Lors de notre vérification, une prestation sans déclaration Dimona préalable a été constatée. Un procès-verbal est dressé ; la sanction vous sera notifiée par recommandé.",
  ),
  voice_worker_sick_01: voice(
    "voice_worker_sick_01",
    "worker",
    "Chef d'équipe / Ouvrier",
    "Salut patron, désolé d'appeler tôt. Je suis malade ce matin, je passe chez le médecin et je t'envoie le certificat. Il faudra trouver un remplaçant pour aujourd'hui.",
  ),
  voice_worker_breakdown_01: voice(
    "voice_worker_breakdown_01",
    "worker",
    "Chef d'équipe / Ouvrier",
    "Gros souci avec la camionnette : elle ne démarre plus et le voyant moteur clignote. J'appelle le dépannage, la tournée de ce matin est compromise.",
  ),
  voice_worker_weather_stop_01: voice(
    "voice_worker_weather_stop_01",
    "worker",
    "Chef d'équipe / Ouvrier",
    "On ne peut pas avancer sur le chantier aujourd'hui, il pleut trop fort et le terrain est impraticable. On rentre au dépôt — vois si tu actives le chômage temporaire intempéries.",
  ),
  voice_client_late_payment_01: voice(
    "voice_client_late_payment_01",
    "customer",
    "Client B2B",
    "Bonjour, concernant votre facture : notre comptable a du retard sur la clôture mensuelle. Le virement devrait partir d'ici une quinzaine de jours, désolé pour le décalage.",
  ),
  voice_client_quote_signed_01: voice(
    "voice_client_quote_signed_01",
    "customer",
    "Client",
    "Bonjour ! Votre devis est validé par la direction. Je viens de le renvoyer signé par mail, on peut bloquer les dates de démarrage.",
  ),
  voice_subcontractor_30bis_01: voice(
    "voice_subcontractor_30bis_01",
    "subcontractor",
    "Sous-traitant",
    "Je t'envoie ma facture pour le chantier. J'ai un retard temporaire côté ONSS : vérifie l'obligation de retenue légale (article 30bis) avant d'effectuer le virement.",
  ),
} as const satisfies Record<string, VoiceEntry>;

export type SfxId = keyof typeof sfxManifest;
export type VoiceId = keyof typeof voiceManifest;

/** Le moteur ne connaît que l'id du déclencheur (`RandomEvent.voicemailTriggerId`). */
export const voicemailTriggers: readonly (VoicemailTrigger & { readonly audioIds: readonly VoiceId[] })[] = [
  // Le message parle de la limite dépassée : il suit un prélèvement refusé, pas un simple passage sous zéro.
  { id: "banker_overdraft_limit", eventKinds: ["liability_missed", "loan_payment_missed"], callerRole: "banker", audioIds: ["voice_banker_overdraft_01"], cooldownDays: 14, isUrgent: true },
  { id: "banker_loan_refused", eventKinds: ["loan_refused"], callerRole: "banker", audioIds: ["voice_banker_loan_refused_01"], cooldownDays: 0, isUrgent: false },
  { id: "banker_loan_approved", eventKinds: ["loan_approved"], callerRole: "banker", audioIds: ["voice_banker_loan_approved_01"], cooldownDays: 0, isUrgent: false },
  { id: "accountant_unpaid_debt", eventKinds: ["formal_notice"], callerRole: "accountant", audioIds: ["voice_accountant_unpaid_debt_01"], cooldownDays: 14, isUrgent: false },
  { id: "accountant_bankruptcy_risk", eventKinds: ["bankruptcy_risk"], callerRole: "accountant", audioIds: ["voice_accountant_bankruptcy_risk_01"], cooldownDays: 30, isUrgent: true },
  { id: "accountant_vat_deadline", eventKinds: ["vat_deadline"], callerRole: "accountant", audioIds: ["voice_accountant_vat_deadline_01"], cooldownDays: 60, isUrgent: true },
  { id: "accountant_wage_indexation", eventKinds: ["wage_indexation"], callerRole: "accountant", audioIds: ["voice_accountant_indexation_01"], cooldownDays: 60, isUrgent: false },
  { id: "onss_inspection", eventKinds: ["social_inspection"], callerRole: "social_inspector", audioIds: ["voice_onss_inspection_01"], cooldownDays: 0, isUrgent: true },
  { id: "onss_dimona_missing", eventKinds: ["dimona_missing"], callerRole: "social_inspector", audioIds: ["voice_onss_dimona_missing_01"], cooldownDays: 0, isUrgent: true },
  { id: "worker_sick", eventKinds: ["worker_sick"], callerRole: "worker", audioIds: ["voice_worker_sick_01"], cooldownDays: 14, isUrgent: false },
  { id: "worker_breakdown", eventKinds: ["vehicle_breakdown"], callerRole: "worker", audioIds: ["voice_worker_breakdown_01"], cooldownDays: 14, isUrgent: false },
  { id: "worker_weather_stop", eventKinds: ["weather_stop"], callerRole: "worker", audioIds: ["voice_worker_weather_stop_01"], cooldownDays: 14, isUrgent: false },
  { id: "client_late_payment", eventKinds: ["customer_payment_late"], callerRole: "customer", audioIds: ["voice_client_late_payment_01"], cooldownDays: 30, isUrgent: false },
  { id: "client_quote_signed", eventKinds: ["quote_signed"], callerRole: "customer", audioIds: ["voice_client_quote_signed_01"], cooldownDays: 14, isUrgent: false },
  { id: "subcontractor_30bis", eventKinds: ["subcontractor_debt"], callerRole: "subcontractor", audioIds: ["voice_subcontractor_30bis_01"], cooldownDays: 0, isUrgent: false },
];
