import { Component, type ReactNode } from "react";

interface Props {
  readonly children: ReactNode;
}

/** Évite un écran vide en cas d'erreur d'affichage. La partie enregistrée n'est pas touchée. */
export class ErrorBoundary extends Component<Props, { readonly hasFailed: boolean }> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override render() {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <div className="pt-safe flex h-full flex-col justify-center gap-4 bg-slate-bar px-6 text-white">
        <h1 className="text-2xl font-bold">L'affichage a rencontré une erreur</h1>
        <p className="text-on-slate">Votre partie est enregistrée. Relancez pour la reprendre.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-12 rounded-md bg-accent px-4 font-semibold"
        >
          Relancer
        </button>
      </div>
    );
  }
}
