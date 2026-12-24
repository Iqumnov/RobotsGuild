import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("MeetingBrief UI error:", error.name, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1.5rem",
        }}
      >
        <div
          className="pq-glass-card"
          style={{
            maxWidth: "460px",
            width: "100%",
            padding: "1.8rem",
            textAlign: "center",
          }}
        >
          <p
            className="pq-font-brand"
            style={{
              margin: "0 0 0.5rem",
              fontSize: "0.75rem",
              letterSpacing: "0.09em",
              textTransform: "uppercase",
              color: "#991B1B",
              fontWeight: 700,
            }}
          >
            Непредвиденная ошибка интерфейса
          </p>
          <p
            style={{
              margin: "0 0 1.25rem",
              color: "#131628",
              fontSize: "0.95rem",
              lineHeight: 1.55,
            }}
          >
            Попробуйте перезагрузить страницу — данные расшифровок нигде не сохраняются.
          </p>
          <button
            type="button"
            className="pq-scale-btn pq-font-brand"
            onClick={() => window.location.reload()}
            style={{
              background: "linear-gradient(135deg, #0f8a44 0%, #0a6e35 100%)",
              color: "#FFFFFF",
              border: "none",
              height: "44px",
              padding: "0 2rem",
              cursor: "pointer",
              borderRadius: "8px",
              fontWeight: 600,
              fontSize: "0.88rem",
              letterSpacing: "0.02em",
              textTransform: "uppercase",
              boxShadow: "0 10px 24px -10px rgba(15, 138, 68, 0.5)",
            }}
          >
            Перезагрузить
          </button>
        </div>
      </div>
    );
  }
}

