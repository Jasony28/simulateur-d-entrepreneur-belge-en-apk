import { useEffect, useRef } from "react";
import { confirmStart } from "./platform/update";
import { useGameStore, type TabId } from "./store/gameStore";
import { watchForUpdates } from "./store/updateStore";
import { EventModal } from "./ui/components/EventModal";
import { Hud } from "./ui/components/Hud";
import { TabBar } from "./ui/components/TabBar";
import { CallSheet } from "./ui/progress/CallSheet";
import { Prompts } from "./ui/progress/Prompts";
import { modalStack } from "./ui/modals";
import { BankScreen } from "./ui/screens/BankScreen";
import { ContractsScreen } from "./ui/screens/ContractsScreen";
import { DashboardScreen, TimeControls } from "./ui/screens/DashboardScreen";
import { LaunchScreen } from "./ui/screens/LaunchScreen";
import { SettingsScreen } from "./ui/screens/SettingsScreen";
import { TeamScreen } from "./ui/screens/TeamScreen";

const SCREENS: Readonly<Record<TabId, () => React.JSX.Element>> = {
  dashboard: DashboardScreen,
  contracts: ContractsScreen,
  team: TeamScreen,
  bank: BankScreen,
  settings: SettingsScreen,
};

export function App() {
  const phase = useGameStore((state) => state.phase);
  const isReady = phase !== "loading";
  useEffect(() => {
    if (!isReady) return;
    void confirmStart();
    watchForUpdates();
  }, [isReady]);
  if (phase === "loading") return <div className="h-full bg-slate-bar" />;
  return phase === "launch" ? <LaunchScreen /> : <PlayScreen />;
}

function PlayScreen() {
  const tab = useGameStore((state) => state.tab);
  const setTab = useGameStore((state) => state.setTab);
  const isPassing = useGameStore((state) => state.passage !== null);
  const scroller = useRef<HTMLElement>(null);
  const Screen = SCREENS[tab];
  useEffect(() => {
    // Nouvel écran, ou temps qui passe : on remonte voir la scène.
    // Accolades nécessaires : scrollTo renvoie une promesse sur les versions récentes de Chrome.
    void scroller.current?.scrollTo(0, 0);
  }, [tab, isPassing]);

  const isHome = tab === "dashboard";
  // Retour Android : revient d'abord à l'accueil, puis quitte le jeu.
  useEffect(() => (isHome ? undefined : modalStack.open(() => setTab("dashboard"))), [isHome, setTab]);

  return (
    <div className="flex h-full flex-col bg-paper">
      <Hud />
      <main ref={scroller} className="px-safe min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-xl grid-cols-[minmax(0,1fr)] gap-3 py-3">
          <Screen />
        </div>
      </main>
      {tab === "dashboard" && <TimeControls />}
      <TabBar active={tab} onChange={setTab} />
      <EventModal />
      <CallSheet />
      <Prompts />
    </div>
  );
}
