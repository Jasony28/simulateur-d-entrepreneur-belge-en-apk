import "@fontsource-variable/public-sans";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { handleAndroidBack } from "./platform/backButton";
import { useGameStore } from "./store/gameStore";
import { ErrorBoundary } from "./ui/components/ErrorBoundary";
import { modalStack } from "./ui/modals";

const { start, saveNow } = useGameStore.getState();
void start();
void handleAndroidBack(modalStack, saveNow);

const root = document.getElementById("root");
if (root === null) throw new Error("Élément #root absent de index.html");
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
