# Construire l'APK

À faire à partir de l'étape 3 : avant l'interface, il n'y a rien à embarquer dans l'APK.

Prérequis : Node 22 ou plus, Android Studio avec le SDK 36, et JDK 21.

```
npm ci
npm run build              # crée dist/ (script ajouté à l'étape 3 avec Vite)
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
