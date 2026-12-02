import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

export interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Unhandled UI error caught by AppErrorBoundary:", error, info);
  }

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div
          role="alert"
          data-testid="app-error-boundary"
          className="min-h-screen bg-kulgo-canvas text-[#11181C] dark:text-slate-100 flex items-center justify-center p-6"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#F6C8C4] bg-white dark:border-red-500/35 dark:bg-slate-950 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-[#FDF2F2] border border-[#F6C8C4] text-[#B42318] dark:bg-red-500/15 dark:border-red-500/30 dark:text-red-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-semibold text-[#11181C] dark:text-white">
                  Something went wrong
                </h1>
                <p className="text-xs text-[#59656C] dark:text-slate-400 mt-1 leading-relaxed">
                  An unexpected error occurred in the interface. You can try
                  recovering the view or reload the page.
                </p>
              </div>
            </div>

            {this.state.error.message && (
              <pre className="rounded-lg border border-[#F6C8C4] bg-[#FDF2F2] text-[#B42318] dark:border-slate-800 dark:bg-slate-900/80 dark:text-red-200 px-3 py-2 text-[11px] font-mono whitespace-pre-wrap break-words max-h-32 overflow-auto">
                {this.state.error.message}
              </pre>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E1] bg-white hover:bg-[#F9FAF8] text-[#11181C] dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-200 px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Try Again</span>
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="rounded-lg bg-[#047857] hover:bg-[#065F46] text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-slate-950 px-4 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
