import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { reportTelemetry } from '../observability/telemetry';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  requestId?: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error & { requestId?: string }): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || '页面渲染出现未预期异常',
      requestId: error.requestId,
    };
  }

  componentDidCatch(error: Error & { requestId?: string }, info: ErrorInfo): void {
    reportTelemetry({
      message: error.message || 'React ErrorBoundary caught error',
      stack: `${error.stack ?? ''}\n${info.componentStack ?? ''}`,
      requestId: error.requestId,
      source: 'error-boundary',
    });
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleReset = (): void => {
    this.setState({ hasError: false, message: '', requestId: undefined });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="of-grid-bg flex min-h-screen items-center justify-center bg-[var(--of-bg)] p-6 text-[var(--of-text)]">
        <div className="of-surface w-full max-w-lg rounded-2xl p-6 shadow-xl">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-500">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-semibold">界面异常已安全拦截</h1>
              <p className="mt-1 text-xs leading-relaxed text-[var(--of-text-muted)]">
                系统已记录本次错误摘要供运维排查，业务数据未受影响。您可以尝试重试或重新加载页面。
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[var(--of-border)] bg-[var(--of-bg-subtle)] p-3 font-mono text-xs text-rose-600 dark:text-rose-300">
            <div className="break-words">{this.state.message}</div>
            {this.state.requestId && (
              <div className="mt-2 text-[11px] text-[var(--of-text-dim)]">
                Request ID: <span className="text-[var(--of-text)]">{this.state.requestId}</span>
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-3.5 py-2 text-xs font-medium text-[var(--of-text)] hover:border-[var(--of-accent-border)]"
            >
              返回重试
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
