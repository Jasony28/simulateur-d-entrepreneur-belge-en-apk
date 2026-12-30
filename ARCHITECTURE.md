# Architecture

`✔` existe.

```
simulateur-d-entrepreneur-belge-en-apk/
├── ARCHITECTURE.md, ANDROID.md     ✔   structure ; construction de l'APK
├── AUDIO_SETUP.md                  ✔   origine, noms et format des 24 MP3
├── TAUX_A_VERIFIER.md              ✔   paramètres légaux non confirmés, contrôlé par un test
├── package.json, tsconfig.json     ✔   TypeScript strict + Vitest
├── vite.config.ts, index.html      ✔
├── .github/workflows/build-apk.yml ✔   APK construit à chaque push sur main
├── capacitor.config.ts             ✔   webDir: "dist"
├── android/                        ✔   généré par `npx cap add android`, versionné
├── public/audio/
│   ├── voices/*.mp3                ✔   15 messages vocaux, voix de synthèse
│   └── sfx/*.mp3                   ✔   9 bruitages
└── src/
    ├── types/game.ts, cleaning.ts, progress.ts ✔   tous les contrats de données
    ├── data/
    │   ├── laws/
    │   │   ├── belgium.json        ✔   taux et seuils, avec fiabilité et note
    │   │   └── index.ts            ✔   contrôle du JSON à la compilation
    │   ├── sectors/
    │   │   ├── cleaning.json       ✔   CP 121
    │   │   ├── cleaningDeep.json   ✔   module nettoyage : familles, zones, cadences, stock, avantages, marchés
    │   │   ├── landscaping.json    ✔   CP 145.04
    │   │   ├── transport.json      ✔   CP 140.03
    │   │   ├── construction.json   ✔   CP 124
    │   │   ├── tech.json           ✔   CP 200
    │   │   └── index.ts            ✔   contrôle du JSON, secteurs jouables
    │   ├── commonEvents.json       ✔   aléas communs à tous les secteurs
    │   ├── dilemmas.json, teamEvents.json ✔ histoires, choix et suites
    │   ├── traits, rivals, news, goals, badges, lifestyle (.json) ✔ étape 7
    │   ├── cleaningStories.json, cleaningEvents.json ✔ aléas propres au nettoyage
    │   ├── life.ts                 ✔   contrôle de ces fichiers
    │   ├── progress.json, talents.json, haggling.json, progress.ts ✔ niveaux, talents, classement, appels
    │   └── audioManifest.ts        ✔   sons, transcriptions, déclencheurs
    ├── engine/                     fonctions pures, sans React (sauf audio.ts et storage.ts)
    │   ├── cleaning/               ✔   module nettoyage ; inactif si `state.cleaning` vaut null
    │   │   ├── index.ts            ✔   crochets appelés par le moteur commun
    │   │   ├── core.ts             ✔   contexte, zones, tirages propres au module
    │   │   ├── quote.ts            ✔   devis technique et accès aux spécialités
    │   │   ├── planning.ts         ✔   tournées, affectations, horaires
    │   │   ├── costs.ts            ✔   coût horaire, primes, indemnités
    │   │   ├── supplies.ts         ✔   stock, dépôt, blanchisserie
    │   │   ├── workforce.ts        ✔   renforts, avantages, formations, pénibilité
    │   │   ├── quality.ts          ✔   note par chantier, visites, plaintes
    │   │   ├── audit.ts            ✔   marge réelle, pointage, indicateurs
    │   │   ├── takeover.ts         ✔   reprise du personnel
    │   │   ├── tenders.ts          ✔   marchés publics
    │   │   └── cleaning.test.ts    ✔   tests de l'étape 8
    │   ├── simulation.ts           ✔   boucle journalière
    │   ├── simulation.test.ts      ✔
    │   ├── newGame.ts              ✔   état initial
    │   ├── calendar.ts             ✔   dates, jours ouvrables, fériés belges
    │   ├── random.ts               ✔   hasard reproductible
    │   ├── money.ts                ✔   centimes et barèmes par tranches
    │   ├── belgianPayroll.ts       ✔   paie, absences, préavis, Dimona
    │   ├── belgianTax.ts           ✔   TVA, ISoc, IPP, dividendes, 30bis
    │   ├── audio.ts                ✔   lecture des MP3
    │   ├── storage.ts              ✔   Preferences, repli localStorage, migrations
    │   ├── state.ts                ✔   banque, dettes, charges, réserve
    │   ├── contracts.ts            ✔   demandes, signature, prestations, facturation
    │   ├── staffing.ts             ✔   embauche, Dimona, licenciement
    │   ├── assets.ts               ✔   achat, leasing, amortissement
    │   ├── events.ts               ✔   aléas du secteur, contrôle ONSS, décisions
    │   ├── eventTemplates.ts       ✔   effets des événements du JSON
    │   ├── forecast.ts             ✔   échéances et risque de découvert
    │   ├── voicemail.ts            ✔   message vocal d'un événement
    │   ├── mechanics.ts            ✔   démarches, coûts directs, carburant, conduite, MRR, R&D
    │   ├── weather.ts              ✔   intempéries et chômage temporaire
    │   ├── subcontracting.ts       ✔   sous-traitance d'une mission
    │   ├── subcontractorPayment.ts ✔   paiement et retenue 30bis
    │   ├── testBot.ts              ✔   joueur automatique des tests, hors de l'APK
    │   ├── quotes.ts               ✔   conditions du devis, chance d'accord, négociation
    │   ├── banking.ts              ✔   crédits, avis du comité, échéancier, découvert
    │   ├── collections.ts          ✔   rappels, intérêts réclamés, factures perdues
    │   ├── debts.ts                ✔   dettes en retard, mises en demeure, plans d'apurement
    │   ├── insolvency.ts           ✔   PRJ, vote des créanciers, faillite, responsabilité
    │   ├── scaling.ts              ✔   coût d'un aléa selon le véhicule, le contrat ou le chiffre d'affaires
    │   ├── pacing.ts               ✔   espacement des alertes et des voix répétées
    │   ├── charts.ts               ✔   séries et graduations des graphiques
    │   ├── audioCheck.ts           ✔   contrôle des MP3 embarqués
    │   ├── balance.test.ts         ✔   tests de l'étape 6, bornes d'équilibre
    │   ├── life.ts                 ✔   énergie, élans temporaires, rival, fil local
    │   ├── stories.ts              ✔   choix et rythme des histoires
    │   ├── team.ts                 ✔   traits et moral
    │   ├── personal.ts             ✔   épargne privée, boutique, dividendes, apports
    │   ├── career.ts               ✔   compteurs, objectifs, badges
    │   ├── progress.ts, talents.ts ✔   niveaux, talents, classement local, bulletin mensuel
    │   ├── haggling.ts             ✔   négociation au téléphone
    │   ├── challenges.ts           ✔   défis : départ imposé, but, étoiles (données : data/challenges.json)
    │   ├── advertising.ts          ✔   publicités et effet des avis sur les demandes (données : data/clientele.json)
    │   ├── clientele.ts            ✔   avis, réponses et rappel des anciens clients
    │   ├── fittings.ts             ✔   effet des aménagements installés, valeur comptable
    │   ├── workplace.ts            ✔   achat et amortissement des aménagements, chien (données : data/workplace.json)
    │   ├── people.ts               ✔   annonce, candidats, entretien, salaire négocié, formations, attentions (données : data/recruitment.json)
    │   ├── yearReview.ts           ✔   bilan annuel, déduit de l'état
    │   ├── projects.ts             ✔   grands chantiers : offre, étapes, rythme, imprévus, réception (données : data/projects.json, projectEvents.json)
    │   ├── saveCode.ts             ✔   partie copiée ou reprise sous forme de code
    │   ├── advisor.ts              ✔   conseil « à faire maintenant »
    │   ├── progress.test.ts        ✔   tests de l'étape 9
    │   ├── fastForward.ts          ✔   avance jusqu'au prochain événement
    │   ├── life.test.ts            ✔   tests de l'étape 7
    │   ├── history.ts              ✔   journal des événements et décisions
    │   └── crisis.test.ts          ✔   tests de l'étape 5
    ├── platform/
    │   ├── update.ts               ✔   mise à jour depuis le jeu (GitHub, empreinte, retour arrière)
    │   ├── synth.ts                ✔   bruitages de secours si un MP3 manque
    │   ├── haptics.ts              ✔
    │   └── backButton.ts           ✔   pile de modales
    ├── store/
    │   ├── gameStore.ts            ✔   Zustand : relie moteur, sauvegarde, son et UI
    │   ├── engineConfig.ts         ✔   lois + secteur pour le moteur
    │   └── feedback.ts             ✔   son et vibration selon ce qui a changé
    ├── ui/
    │   ├── components/             ✔   HUD, onglets, panneaux, message vocal
    │   ├── screens/                ✔   accueil, tableau de bord, contrats, équipe, banque, réglages
    │   ├── scene/                  ✔   entreprise dessinée, visages
    │   ├── progress/               ✔   bulletin, talents, classement, appel
    │   ├── workplace/              ✔   locaux vus en coupe et aménagements
    │   ├── clientele/              ✔   publicité, avis, anciens clients
    │   ├── team/                   ✔   recrutement et soin de l'équipe
    │   ├── projects/               ✔   grand chantier : offre, suivi, dessin
    │   ├── cleaning/               ✔   audit, planning, pointage, stock, renforts, spécialités, marchés publics
    │   └── charts/                 ✔   Recharts, chargé à la première ouverture de Banque
    ├── main.tsx, App.tsx           ✔
    └── index.css                   ✔   Tailwind, couleurs et safe-area
```

## Règles

- `advanceDay(state, config)` : lois et secteur sont injectés, jamais importés par le moteur.
- Montants en centimes entiers dans l'état, en euros dans les JSON.
- `postToBank` est le seul point d'écriture du solde : journal et solde restent d'accord.
- Pas de `Math.random()` ni de `Date.now()` dans le moteur.
- `trésorerie disponible = solde bancaire − réserve « TVA, précompte & cotisations dus »`.
- Le jeu se met en pause sur un événement critique et attend si une décision est requise.
- `addLiability` crée une dette à échéance, `recordExpense` une charge : payer n'est pas dépenser.
- `issueInvoices` ajoute la TVA de chaque facture à `accruals.outputVat`.
- L'interface affiche et transmet ; tout calcul vient de `src/engine/`.
- `archiveOldRecords` retire chaque mois les vieilles écritures closes : la sauvegarde reste petite.
- L'équilibrage du marché (prix, retards, demandes) est dans `market` du secteur : hypothèses de jeu.
- Une mécanique sectorielle est choisie par son `kind`, jamais par le nom du secteur.
- `permits` décrit les licences et assurances d'un secteur ; `requiredPermitIds` les exige pour un service.
- `operations` dans l'état garde les choix du joueur, les démarches, la météo et le prix du carburant.
- Changer la forme de l'état impose une nouvelle version de sauvegarde et sa migration dans `storage.ts`.

- Un effet `schedule` tire l'issue d'une décision tout de suite ; `raiseScheduledEvents` la révèle à sa date.
- Les frais de retard s'ajoutent avant la clôture du mois : ils appartiennent à la bonne année.
- Une PRJ gèle les dettes par `isFrozen` ; les tranches d'un plan partagent un `planId`.
- Les conditions de crédit de `banking.ts` sont commerciales, sans valeur légale.

- Un coût d'événement est toujours un `ScaledAmount` : part d'une base, entre un minimum et un maximum.
- Seul un événement `critical` arrête le temps ; un `warning` avec des choix attend dans les alertes.
- Une urgence (découvert, ONSS, TVA, PRJ, dette envers l'État) n'est jamais espacée par `pacing.ts`.
- `operatingResult` est avant impôt, `netResult` après l'impôt estimé du mois.

- L'étape 7 vit dans `game.life`, avec ses propres tirages : une histoire ne change pas le hasard économique.
- Une histoire est un modèle d'événement avec un bloc `story` (groupe, secteurs, poids, mois) ; sans ce bloc, c'est une suite.
- `stories.ts` décide du moment et de l'histoire ; la première réponse est la plus sage, la dernière la plus risquée.
- L'épargne du dirigeant n'est créditée que par des sorties réelles de la banque : prélèvement, dividende, loyer.
- L'argent caché ne passe jamais par la banque : `life.concealed` le garde en mémoire pour un contrôle.
- Une facture décidée après la clôture du mois est datée du lendemain.
- Un objectif ne donne jamais d'argent ; un objectif répétable devient plus ambitieux à chaque fois.

- Un grand chantier est un contrat `milestones` : `projects.ts` le facture, jamais `issueInvoices`. Ses tirages lui sont propres.

## Commandes

```
npm install
npm run dev
npm run typecheck
npm test
npm run build
```
