# Construire l'APK

## Depuis GitHub, sans ordinateur

Chaque push sur `main` lance « Construire l'APK » (`.github/workflows/build-apk.yml`).

1. Sur le téléphone, ouvrir ce lien, toujours le même :
   https://github.com/Jasony28/simulateur-d-entrepreneur-belge-en-apk/releases/download/apk/app-debug.apk
2. Ouvrir le fichier téléchargé et autoriser l'installation depuis cette source.

Le lien donne la dernière construction réussie de `main`. Installer par-dessus garde la partie.

## Mises à jour depuis le jeu

Chaque push sur `main` publie aussi `jeu.zip` et `mise-a-jour.json`. À l'ouverture, le jeu compare les versions et propose
l'installation (`src/platform/update.ts`). Une version qui ne démarre pas est retirée au lancement suivant.

- Nouvelle version : augmenter `version` dans `package.json` et écrire ses nouveautés dans `src/data/updates.json`.
- Module Capacitor ou fichier de `android/` modifié : mettre `minimumApp` à cette version. Le jeu renvoie alors vers l'APK.
- Le travail « Essayer la mise à jour sur Android » rejoue une mise à jour sur un émulateur.

## Clé de test

La clé de test est dans le cache GitHub, relu tous les trois jours pour ne pas être effacé (`garder-cle.yml`). Son empreinte
est dans `android/signature.sha256` : un APK signé autrement n'est jamais publié, car il obligerait à désinstaller le jeu et
effacerait la partie. Les mises à jour depuis le jeu ne dépendent pas de cette clé.

## Sur un ordinateur

Prérequis : Node 22 ou plus, Android Studio avec le SDK 36, et JDK 21.

```
npm ci
npm run build              # crée dist/
npx cap sync android       # copie dist/ et les plugins dans android/
cd android
./gradlew assembleDebug    # sous Windows : gradlew.bat assembleDebug
```

APK obtenu : `android/app/build/outputs/apk/debug/app-debug.apk`.

- Hors ligne : `capacitor.config.ts` n'a pas de `server.url`, donc pages, données et MP3 sont dans l'APK.
- Les MP3 vont dans `public/audio/voices/` et `public/audio/sfx/`, sous le nom exact de `src/data/audioManifest.ts`.
- Capacitor reste en version 8 : la version 9 exige Node 24. Garder tous les paquets `@capacitor/*` sur la même version majeure.
- `appId` ne peut plus changer après une publication sur le Play Store.
- Ne jamais versionner la clé de signature (`*.jks`, `*.keystore`).
