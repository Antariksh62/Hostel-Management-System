import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("Uncaught UI error:", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-6 text-foreground">
          <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 text-center shadow-sm space-y-4">
            <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertTriangle className="size-6" aria-hidden />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold">Something went wrong</h1>
              <p className="text-sm text-muted-foreground">
                An unexpected interface error occurred. Try reloading the page to recover safely.
              </p>
              {import.meta.env.DEV && this.state.error?.message ? (
                <pre className="mt-3 max-h-32 overflow-auto rounded-lg bg-muted p-2.5 text-left text-xs text-muted-foreground">
                  {this.state.error.message}
                </pre>
              ) : null}
            </div>
            <div className="flex items-center justify-center gap-2">
              <Button type="button" variant="outline" onClick={this.handleReset}>
                Try again
              </Button>
              <Button type="button" onClick={() => window.location.reload()}>
                <RefreshCw className="mr-1.5 size-4" aria-hidden />
                Reload page
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
