import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";

const STEPS = [
  "Читаю расшифровку...",
  "Выделяю договорённости...",
  "Проверяю задачи и сроки...",
];

export function LoadingState() {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setStep((prev) => {
        if (prev + 1 >= STEPS.length - 1) {
          window.clearInterval(id);
          return STEPS.length - 1;
        }
        return prev + 1;
      });
    }, 1700);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        justifyContent: "center",
        width: "100%",
        marginTop: "1.75rem",
      }}
    >
      <div
        id="audit-loading-indicator"
        className="pq-glass-pill pq-font-brand pq-fade-up"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.6rem",
          padding: "0.5rem 1.25rem",
          color: "#0a6e35",
          fontSize: "0.84rem",
          fontWeight: 500,
        }}
      >
        <svg
          className="pq-spinner"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-6.219-8.56" />
        </svg>
        <span>{STEPS[step]}</span>
      </div>
    </div>
  );
}

interface ErrorStateProps {
  message: string;
  retryable: boolean;
  onRetry: () => void;
}

export function ErrorState({ message, retryable, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="pq-glass-card pq-fade-up"
      style={{
        width: "100%",
        maxWidth: "760px",
        margin: "2rem auto 0",
        padding: "1.35rem 1.6rem",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "1rem",
      }}
    >
      <div style={{ flex: "1 1 260px" }}>
        <div
          className="pq-font-brand"
          style={{
            fontSize: "0.73rem",
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "#991B1B",
            fontWeight: 600,
            marginBottom: "0.3rem",
          }}
        >
          Ошибка обработки
        </div>
        <p
          style={{
            margin: 0,
            fontSize: "0.94rem",
            lineHeight: 1.55,
            color: "#131628",
            overflowWrap: "anywhere",
          }}
        >
          {message}
        </p>
      </div>

      {retryable && (
        <button
          id="btn-retry"
          type="button"
          className="pq-scale-btn pq-font-brand"
          onClick={onRetry}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.45rem",
            height: "40px",
            padding: "0 1.25rem",
            borderRadius: "8px",
            border: "1px solid rgba(15, 138, 68, 0.3)",
            background: "rgba(15, 138, 68, 0.1)",
            color: "#0a6e35",
            fontSize: "0.84rem",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <RotateCcw size={14} strokeWidth={2} aria-hidden="true" />
          Повторить
        </button>
      )}
    </div>
  );
}
