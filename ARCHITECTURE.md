# Architecture

`✔` existe (étapes 1 et 2). `[n]` sera créé à l'étape n.

```
simulateur-d-entrepreneur-belge-en-apk/
├── ARCHITECTURE.md, ANDROID.md     ✔   structure ; construction de l'APK
├── package.json, tsconfig.json     ✔   TypeScript strict + Vitest
├── vite.config.ts, index.html      [3]
├── capacitor.config.ts             ✔   webDir: "dist"
├── android/                        ✔   généré par `npx cap add android`, versionné
├── public/audio/
│   ├── voices/*.mp3                à déposer : voix ElevenLabs pré-générées
│   └── sfx/*.mp3                   à déposer
└── src/
    ├── types/game.ts               ✔   tous les contrats de données
    ├── data/
    │   ├── laws/
    │   │   ├── belgium.json        ✔   taux et seuils, avec fiabilité et note
    │   │   └── index.ts            ✔   contrôle du JSON à la compilation
    │   ├── sectors/
    │   │   ├── cleaning.json       [3]
    │   │   ├── landscaping.json    [4]
    │   │   ├── transport.json      [4]
    │   │   ├── construction.json   [4]
    │   │   ├── tech.json           [4]
    │   │   └── index.ts            [3]
    │   └── audioManifest.ts        ✔   sons, transcriptions, déclencheurs
    ├── engine/                     fonctions pures, sans React (sauf audio.ts et storage.ts)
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
    │   ├── contracts.ts            [3] prestations et facturation
    │   ├── mechanics.ts            [4] règles propres aux secteurs
    │   ├── quotes.ts               [5] devis et négociation
    │   ├── banking.ts              [5] crédits et refus
    │   ├── insolvency.ts           [5] PRJ et faillite
    │   └── events.ts               [5] contrôles et aléas
    ├── platform/
    │   ├── haptics.ts              ✔
    │   └── backButton.ts           ✔   pile de modales
    ├── store/gameStore.ts          [3] Zustand : relie moteur, sauvegarde et UI
    ├── ui/
    │   ├── components/             [3] HUD, tableaux, modales, message vocal
    │   ├── screens/                [3] nouvelle partie, tableau de bord, factures, équipe
    │   └── charts/                 [6] Recharts
    ├── main.tsx, App.tsx           [3]
    └── index.css                   [3] Tailwind et safe-area
```

## Règles

- `advanceDay(state, config)` : lois et secteur sont injectés, jamais importés par le moteur.
- Montants en centimes entiers dans l'état, en euros dans les JSON.
- `postToBank` est le seul point d'écriture du solde : journal et solde restent d'accord.
- Pas de `Math.random()` ni de `Date.now()` dans le moteur.
- `trésorerie disponible = solde bancaire − réserve « TVA, précompte & cotisations dus »`.
- Le jeu se met en pause sur un événement critique et attend si une décision est requise.
- `addLiability` crée une dette à échéance, `recordExpense` une charge : payer n'est pas dépenser.
- `issueInvoices` (étape 3) devra ajouter la TVA de chaque facture à `accruals.outputVat`.
- Une mécanique sectorielle est choisie par son `kind`, jamais par le nom du secteur.

## Commandes

```
npm install
npm run typecheck
npm test
```
