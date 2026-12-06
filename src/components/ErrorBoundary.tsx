import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Copy, Home, RefreshCw } from "lucide-react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("FinalSub UI ErrorBoundary caught error:", error, info.componentStack);
  }

  private handleResetHome = () => {
    this.setState({ error: null, copied: false });
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleCopy = async () => {
    const text = this.state.error
      ? `${this.state.error.name}: ${this.state.error.message}\n${this.state.error.stack ?? ""}`
      : "";
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2500);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-app-bg p-6 text-text-primary">
        <div className="w-full max-w-lg rounded-[1.4rem] border border-border-default bg-surface-raised p-6 shadow-lg">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-danger/10 text-danger">
              <AlertTriangle size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-lg font-bold text-text-primary">
                界面出现意外错误 / Unexpected UI Error
              </h1>
              <p className="mt-1.5 text-sm leading-6 text-text-secondary">
                当前页面渲染中断，本地任务与已保存文件不受影响。可返回首页继续使用或重载窗口。
              </p>
            </div>
          </div>

          <pre className="mt-4 max-h-40 overflow-auto rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 font-mono text-xs text-danger">
            {this.state.error.message || String(this.state.error)}
          </pre>

          <div className="mt-5 flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={this.handleCopy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-surface px-3.5 py-2 text-xs font-semibold text-text-secondary transition hover:bg-surface-overlay hover:text-text-primary"
            >
              <Copy size={14} />
              {this.state.copied ? "已复制 / Copied" : "复制错误 / Copy"}
            </button>
            <button
              type="button"
              onClick={this.handleResetHome}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-surface px-3.5 py-2 text-xs font-semibold text-text-primary transition hover:bg-surface-overlay"
            >
              <Home size={14} />
              返回首页 / Home
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-hover"
            >
              <RefreshCw size={14} />
              重载应用 / Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
