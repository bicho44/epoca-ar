import React from 'react';
import { RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Error inesperado en la aplicación.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Época AR ErrorBoundary caught:', error);
  }

  handleRecover = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // ignore cleanup errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[100dvh] items-center justify-center bg-paper-100 p-6 text-ink-900">
          <div className="w-full max-w-sm space-y-4 rounded-3xl border border-paper-300 bg-paper-50 p-6 text-center shadow-editorial">
            <p className="text-xs font-semibold uppercase tracking-widest text-copper-600">
              Época AR
            </p>
            <h1 className="font-editorial text-2xl font-bold text-ink-900">
              Ocurrió un inconveniente al cargar
            </h1>
            <p className="text-xs text-ink-600">
              Tocá el botón para limpiar la caché local y reiniciar la aplicación.
            </p>
            {this.state.errorMessage && (
              <p className="rounded-xl bg-paper-200/70 px-3 py-2 font-mono text-[11px] text-ink-600">
                {this.state.errorMessage.slice(0, 160)}
              </p>
            )}
            <button
              type="button"
              onClick={this.handleRecover}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-copper-500 px-4 py-3 text-sm font-bold text-paper-50 shadow hover:bg-copper-600"
            >
              <RefreshCw className="h-4 w-4" />
              Limpiar caché y recargar
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
