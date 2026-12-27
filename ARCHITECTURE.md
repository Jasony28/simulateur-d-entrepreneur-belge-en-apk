# Architecture

`✔` existe (étape 1). `[n]` sera créé à l'étape n.

```
simulateur-d-entrepreneur-belge-en-apk/
├── ARCHITECTURE.md                 ✔
├── package.json, tsconfig.json     ✔   TypeScript strict + Vitest
├── vite.config.ts, index.html      [3]
├── capacitor.config.ts             [2] webDir: "dist"
├── android/                        [2] généré par `npx cap add android`, versionné
├── public/audio/
│   ├── voices/*.mp3                [2] voix ElevenLabs pré-générées
│   └── sfx/*.mp3                   [2]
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
    │   └── audioManifest.ts        [2]
    ├── engine/                     fonctions pures, sans React (sauf audio.ts, qui pilote le son)
    │   ├── simulation.ts           ✔   boucle journalière
    │   ├── simulation.test.ts      ✔
    │   ├── newGame.ts              ✔   état initial
    │   ├── calendar.ts             ✔   dates, jours ouvrables, fériés belges
    │   ├── random.ts               ✔   hasard reproductible
    │   ├── belgianPayroll.ts       [2] + tests
    │   ├── belgianTax.ts           [2] + tests
    │   ├── audio.ts                [2]
    │   ├── contracts.ts            [3] prestations et facturation
    │   ├── mechanics.ts            [4] règles propres aux secteurs
    │   ├── quotes.ts               [5] devis et négociation
    │   ├── banking.ts              [5] crédits et refus
    │   ├── insolvency.ts           [5] PRJ et faillite
    │   └── events.ts               [5] contrôles et aléas
    ├── platform/
    │   ├── storage.ts              [2] Preferences, repli localStorage, migrations
    │   ├── haptics.ts              [3]
    │   └── backButton.ts           [3]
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
- Une mécanique sectorielle est choisie par son `kind`, jamais par le nom du secteur.

## Commandes

```
npm install
npm run typecheck
npm test
```
