# Voix et bruitages

Les 15 voix et les 9 bruitages sont fournis avec le jeu et lus sur l'appareil, sans réseau.

- **Voix** : voix de synthèse créées par une IA, avec Supertonic 3 (Supertone Inc., licence MIT jointe au modèle distribué
  par le projet sherpa-onnx). Aucune personne réelle n'a été enregistrée ni imitée à notre demande.
- **Bruitages** : calculés pour ce jeu, sans enregistrement extérieur.

Un fichier supprimé n'empêche pas de jouer : le jeu fabrique alors un bruitage de secours, et une sonnerie annonce le texte
du message. Pour changer un son, remplacer le MP3 en gardant exactement son nom.

## Format

| | Voix | Bruitages |
|---|---|---|
| Format | MP3 mono | MP3 mono |
| Débit | 64 kbps | 96 à 128 kbps |
| Fréquence | 44,1 kHz | 44,1 kHz |
| Durée | 8 à 20 s | moins de 3 s |

Les noms doivent être exacts : minuscules, `_`, extension `.mp3`.

## 15 voix, dans `public/audio/voices/`

| Fichier | Personnage | Texte |
|---|---|---|
| `voice_banker_overdraft_01.mp3` | Conseiller bancaire | Bonjour, c'est votre conseiller bancaire. Votre compte professionnel vient de passer sous la limite de découvert autorisée. Sans régularisation sous 48 heures, les paiements automatiques risquent d'être bloqués. Rappelez-moi vite. |
| `voice_banker_loan_refused_01.mp3` | Conseiller bancaire | Rebonjour. Le comité de crédit vient de rendre son avis : nous ne pouvons malheureusement pas suivre sur votre demande de financement. Vos ratios d'endettement et votre trésorerie libre sont trop tendus pour le moment. |
| `voice_banker_loan_approved_01.mp3` | Conseiller bancaire | Bonjour, bonne nouvelle : votre dossier de financement est passé en comité. Il ne manque plus que votre signature pour débloquer les fonds sur le compte de la société. |
| `voice_accountant_unpaid_debt_01.mp3` | Comptable | C'est ton comptable. Une mise en demeure vient d'arriver pour une dette impayée. Avec les intérêts de retard qui courent, appelle-moi aujourd'hui qu'on négocie un plan d'apurement avant le contentieux. |
| `voice_accountant_bankruptcy_risk_01.mp3` | Comptable | Je vais être franc : au rythme actuel, tu risques la cessation de paiement dans quelques semaines. Pour éviter une citation en faillite, il faut envisager une PRJ dès maintenant. |
| `voice_accountant_vat_deadline_01.mp3` | Comptable | Petit rappel rapide : la déclaration TVA approche. Assure-toi que la réserve est bien bloquée sur le compte pour éviter toute amende de retard. |
| `voice_accountant_indexation_01.mp3` | Comptable | J'ai recalculé tes prévisions suite à l'indexation salariale. Ta masse salariale augmente dès le mois prochain : pense à adapter tes tarifs sur les prochains devis. |
| `voice_onss_inspection_01.mp3` | Inspecteur ONSS | Service d'inspection sociale ONSS. Nous effectuons un contrôle de conformité. Merci de préparer immédiatement le registre des présences, les contrats et les attestations Dimona. |
| `voice_onss_dimona_missing_01.mp3` | Inspecteur ONSS | Lors de notre vérification, une prestation sans déclaration Dimona préalable a été constatée. Un procès-verbal est dressé ; la sanction vous sera notifiée par recommandé. |
| `voice_worker_sick_01.mp3` | Chef d'équipe / Ouvrier | Salut patron, désolé d'appeler tôt. Je suis malade ce matin, je passe chez le médecin et je t'envoie le certificat. Il faudra trouver un remplaçant pour aujourd'hui. |
| `voice_worker_breakdown_01.mp3` | Chef d'équipe / Ouvrier | Gros souci avec la camionnette : elle ne démarre plus et le voyant moteur clignote. J'appelle le dépannage, la tournée de ce matin est compromise. |
| `voice_worker_weather_stop_01.mp3` | Chef d'équipe / Ouvrier | On ne peut pas avancer sur le chantier aujourd'hui, il pleut trop fort et le terrain est impraticable. On rentre au dépôt — vois si tu actives le chômage temporaire intempéries. |
| `voice_client_late_payment_01.mp3` | Client B2B | Bonjour, concernant votre facture : notre comptable a du retard sur la clôture mensuelle. Le virement devrait partir d'ici une quinzaine de jours, désolé pour le décalage. |
| `voice_client_quote_signed_01.mp3` | Client | Bonjour ! Votre devis est validé par la direction. Je viens de le renvoyer signé par mail, on peut bloquer les dates de démarrage. |
| `voice_subcontractor_30bis_01.mp3` | Sous-traitant | Je t'envoie ma facture pour le chantier. J'ai un retard temporaire côté ONSS : vérifie l'obligation de retenue légale (article 30bis) avant d'effectuer le virement. |

## 9 bruitages, dans `public/audio/sfx/`

| Fichier | Usage |
|---|---|
| `sfx_wire_in.mp3` | Virement reçu |
| `sfx_quote_signed.mp3` | Devis signé |
| `sfx_bank_alert.mp3` | Alerte bancaire |
| `sfx_notification.mp3` | Notification |
| `sfx_error.mp3` | Action impossible |
| `sfx_click.mp3` | Appui sur un bouton |
| `sfx_level.mp3` | Niveau atteint |
| `sfx_win.mp3` | Défi réussi |
| `sfx_lose.mp3` | Défi manqué |

## Remplacer un son

1. Convertir si besoin : `ffmpeg -i entree.mp3 -ac 1 -ar 44100 -b:a 64k voice_worker_sick_01.mp3`
2. Sur GitHub, ouvrir `public/audio/voices` ou `public/audio/sfx`, puis « Add file », « Upload files », et valider sur `main`.
3. Dans le jeu, Réglages, « Fichiers audio » doit afficher 15/15 voix et 9/9 bruitages.

Le dépôt est public : vérifier que la licence du son permet cet usage.
