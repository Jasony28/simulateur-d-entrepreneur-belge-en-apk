import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // Définitif après la première publication sur le Play Store.
  appId: "be.simulateur.entrepreneur",
  appName: "Simulateur d'entrepreneur",
  // Pas de `server.url` : tout est embarqué dans l'APK, le jeu fonctionne hors ligne.
  webDir: "dist",
  plugins: {
    // Le bandeau du haut est foncé : icônes système claires.
    SystemBars: { style: "DARK", initialViewportFitValueHint: "cover" },
  },
};

export default config;
