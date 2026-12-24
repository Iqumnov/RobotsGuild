import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";

interface LoadingPhase {
  afterSec: number;
  label: string;
}

const PHASES: LoadingPhase[] = [
  { afterSec: 0, label: "Читаю текст…" },
  { afterSec: 2, label: "Ищу договорённости…" },
  { afterSec: 5, label: "Отделяю даты от сроков…" },
  { afterSec: 9, label: "Проверяю детали…" },
  { afterSec: 13, label: "Долгая встреча — уточняю…" },
];

const SKELETON_ROWS = [
  { titleWidth: "60%", ownerWidth: "56px", deadlineWidth: "74px" },
  { titleWidth: "66%", ownerWidth: "52px", deadlineWidth: null },
  { titleWidth: "46%", ownerWidth: null, deadlineWidth: null },
] as const;

function getPhaseLabel(elapsedSec: number): string {
  let label = PHASES[0].label;
  for (const phase of PHASES) {
    if (elapsedSec >= phase.afterSec) {
      label = phase.label;
    }
  }
  return label;
}

interface LoadingStateProps {
  inputChars: number;
}

export function LoadingState({ inputChars }: LoadingStateProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const phaseLabel = getPhaseLabel(elapsedSec);
  const rows = inputChars > 0 && inputChars < 180 ? SKELETON_ROWS.slice(0, 2) : SKELETON_ROWS;
  const charsLabel = inputChars > 0 ? `${inputChars.toLocaleString("ru-RU")} симв.` : "";
  const metaText =
    elapsedSec >= 2
      ? charsLabel
        ? `${charsLabel} · ${elapsedSec} с`
        : `${elapsedSec} с`
      : charsLabel;

  return (
    <section
      id="audit-loading-indicator"
      aria-busy="true"
      aria-label="Идёт разбор встречи"
      className="pq-fade-up"
      style={{
        width: "100%",
        maxWidth: "760px",
        margin: "2.25rem auto 0",
        display: "flex",
        flexDirection: "column",
        gap: "1.15rem",
      }}
    >
      {/* Summary skeleton card — exact geometry match with SummaryResults */}
      <article className="pq-glass-card" style={{ padding: "1.6rem 1.8rem" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.35rem 0.75rem",
            marginBottom: "0.95rem",
          }}
        >
          <h2
            className="pq-font-brand"
            style={{
              margin: 0,
              fontSize: "0.74rem",
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "#0a6e35",
              fontWeight: 700,
            }}
          >
            Резюме встречи
          </h2>

          <div
            role="status"
            aria-live="polite"
            className="pq-font-brand"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.45rem",
              fontSize: "0.76rem",
              fontWeight: 500,
              color: "#0a6e35",
            }}
          >
            <svg
              className="pq-spinner"
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>{phaseLabel}</span>
          </div>
        </div>

        <div
          aria-hidden="true"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.76rem",
            padding: "0.18rem 0 0.12rem",
          }}
        >
          <span className="rg-skeleton-bar" style={{ height: "0.95rem", width: "100%" }} />
          <span className="rg-skeleton-bar" style={{ height: "0.95rem", width: "92%" }} />
          <span className="rg-skeleton-bar" style={{ height: "0.95rem", width: "62%" }} />
        </div>
      </article>

      {/* Action items skeleton card — reflects optional owner/deadline structure */}
      <article className="pq-glass-card" style={{ padding: "1.6rem 1.8rem" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            marginBottom: "1rem",
          }}
        >
          <h2
            className="pq-font-brand"
            style={{
              margin: 0,
              fontSize: "0.74rem",
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "#0a6e35",
              fontWeight: 700,
            }}
          >
            Задачи
          </h2>

          {metaText && (
            <span
              aria-hidden="true"
              className="pq-font-mono"
              style={{
                fontSize: "0.72rem",
                color: "#5b5f73",
              }}
            >
              {metaText}
            </span>
          )}
        </div>

        <ul
          aria-hidden="true"
          style={{
            margin: 0,
            padding: 0,
            listStyle: "none",
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
          }}
        >
          {rows.map((row, idx) => (
            <li
              key={idx}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.55rem 0.9rem",
                paddingBottom: idx === rows.length - 1 ? 0 : "0.75rem",
                borderBottom: idx === rows.length - 1 ? "none" : "1px solid #e6e7ee",
              }}
            >
              <span
                className="rg-skeleton-bar"
                style={{ height: "0.94rem", width: row.titleWidth, minWidth: "160px", maxWidth: "100%" }}
              />
              {(row.ownerWidth || row.deadlineWidth) && (
                <span style={{ display: "inline-flex", gap: "0.4rem" }}>
                  {row.ownerWidth && (
                    <span
                      className="rg-skeleton-bar rg-skeleton-pill"
                      style={{ height: "1.32rem", width: row.ownerWidth }}
                    />
                  )}
                  {row.deadlineWidth && (
                    <span
                      className="rg-skeleton-bar rg-skeleton-pill"
                      style={{ height: "1.32rem", width: row.deadlineWidth }}
                    />
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      </article>
    </section>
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
