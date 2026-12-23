import { Component, type ErrorInfo, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page empty">
        <h1>This screen stopped working</h1>
        <p>Saved bills are safe. Start again from the scan screen.</p>
        <a className="button primary" href="/">Scan a bill</a>
      </main>
    );
  }
}
