import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering or network error.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ASTRION ErrorBoundary caught:', error, info);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#04070f] p-6 text-slate-100">
          <div className="w-full max-w-md border border-sky-400/30 bg-[#070d1b] p-6 shadow-2xl">
            <div className="font-display text-xl font-bold tracking-[0.14em] text-sky-300 uppercase">
              ASTRION · Telemetry Recovery
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              A subsystem encountered an unexpected error. Reload to reinitialize flight systems.
            </p>
            <div className="mt-4 border border-slate-700/70 bg-black/50 p-3 font-mono text-xs text-amber-300 break-words">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 w-full bg-sky-400 px-4 py-2.5 font-display text-sm font-bold tracking-[0.14em] text-slate-950 uppercase transition-colors hover:bg-sky-300"
            >
              Reinitialize Flight Deck
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
