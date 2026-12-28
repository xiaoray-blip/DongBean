import { Component, type ErrorInfo, type ReactNode } from "react";
import { tr } from "../en/tr";

type Props = { children: ReactNode };

type State = { error: Error | null };

export class RootErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[playmate] render error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="shell" style={{ padding: 24, maxWidth: 560 }}>
          <h1 className="title" style={{ fontSize: "1.25rem" }}>
            {tr("界面加载出错", "UI failed to load")}
          </h1>
          <p className="muted small" style={{ marginTop: 12, whiteSpace: "pre-wrap" }}>
            {this.state.error.message}
          </p>
          <button
            type="button"
            className="ghost"
            style={{ marginTop: 16 }}
            onClick={() => window.location.reload()}
          >
            {tr("重新加载", "Reload")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
