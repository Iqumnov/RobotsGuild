import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  formatBriefAsMarkdown,
  type MeetingBrief,
  type SummarizeSuccessResponse,
} from "@shared/schema";

interface SummaryResultsProps {
  brief: MeetingBrief;
  meta: SummarizeSuccessResponse["meta"];
}

type CopyState = "idle" | "copied" | "error";

function fallbackCopyText(text: string): boolean {
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.setAttribute("readonly", "");
  helper.style.position = "fixed";
  helper.style.top = "-9999px";
  helper.style.left = "-9999px";
  document.body.appendChild(helper);
  try {
    helper.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(helper);
  }
}

export function SummaryResults({ brief, meta }: SummaryResultsProps) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopyState("idle");
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, [brief]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const scheduleReset = () => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      resetTimerRef.current = null;
    }, 2000);
  };

  const handleCopy = async () => {
    const markdown = formatBriefAsMarkdown(brief);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
        setCopyState("copied");
        scheduleReset();
        return;
      }
    } catch {
      // Fall through to execCommand fallback
    }

    setCopyState(fallbackCopyText(markdown) ? "copied" : "error");
    scheduleReset();
  };

  const safeDurationMs = Number.isFinite(meta.durationMs) ? Math.max(0, meta.durationMs) : 0;
  const safeDurationSec = (safeDurationMs / 1000).toFixed(1);
  const copyLabel =
    copyState === "copied"
      ? "Скопировано в Markdown"
      : copyState === "error"
        ? "Не удалось скопировать"
        : "Скопировать в Markdown";

  return (
    <section
      aria-live="polite"
      aria-label="Результат разбора встречи"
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
      {/* Summary card */}
      <article className="pq-glass-card" style={{ padding: "1.6rem 1.8rem" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            marginBottom: "0.85rem",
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

          <button
            id="btn-copy-md"
            type="button"
            className="pq-scale-btn pq-font-brand"
            onClick={handleCopy}
            title={copyLabel}
            aria-label={copyLabel}
            style={{
              background: "transparent",
              border: "none",
              padding: "0.25rem 0.4rem",
              cursor: "pointer",
              color:
                copyState === "copied"
                  ? "#0a6e35"
                  : copyState === "error"
                    ? "#991B1B"
                    : "#5b5f73",
              display: "inline-flex",
              alignItems: "center",
              gap: "0.35rem",
              fontSize: "0.72rem",
              fontWeight: 500,
              borderRadius: "8px",
            }}
          >
            {copyState === "copied" && <span>Скопировано</span>}
            {copyState === "error" && <span>Ошибка копирования</span>}
            {copyState === "copied" ? (
              <Check size={16} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Copy size={16} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: "1.02rem",
            lineHeight: 1.65,
            fontWeight: 400,
            color: "#131628",
            overflowWrap: "anywhere",
          }}
        >
          {brief.summary}
        </p>
      </article>

      {/* Action items card */}
      <article className="pq-glass-card" style={{ padding: "1.6rem 1.8rem" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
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
            Задачи
          </h2>

          <span
            className="pq-font-mono"
            title={`${meta.provider} · ${meta.model}`}
            style={{
              fontSize: "0.72rem",
              color: "#5b5f73",
            }}
          >
            {brief.tasks.length} · {safeDurationSec}s
          </span>
        </div>

        {brief.tasks.length === 0 ? (
          <p
            style={{
              margin: 0,
              fontSize: "0.96rem",
              fontWeight: 400,
              color: "#5b5f73",
            }}
          >
            На этой встрече конкретные задачи не обсуждались.
          </p>
        ) : (
          <ul
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
            }}
          >
            {brief.tasks.map((task, idx) => (
              <li
                key={`${idx}-${task.title}`}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: "0.5rem 0.9rem",
                  paddingBottom: idx === brief.tasks.length - 1 ? 0 : "0.75rem",
                  borderBottom:
                    idx === brief.tasks.length - 1
                      ? "none"
                      : "1px solid #e6e7ee",
                }}
              >
                <span
                  style={{
                    fontSize: "0.98rem",
                    fontWeight: 500,
                    color: "#131628",
                    lineHeight: 1.5,
                    flex: "1 1 260px",
                    overflowWrap: "anywhere",
                  }}
                >
                  {task.title}
                </span>

                {(task.owner || task.deadline) && (
                  <span style={{ display: "inline-flex", gap: "0.4rem", flexWrap: "wrap", maxWidth: "100%" }}>
                    {task.owner && (
                      <span
                        className="pq-font-brand"
                        style={{
                          fontSize: "0.74rem",
                          color: "#0a6e35",
                          background: "rgba(15, 138, 68, 0.1)",
                          padding: "0.18rem 0.62rem",
                          borderRadius: "9999px",
                          fontWeight: 600,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {task.owner}
                      </span>
                    )}
                    {task.deadline && (
                      <span
                        className="pq-font-mono"
                        style={{
                          fontSize: "0.72rem",
                          color: "#5b5f73",
                          background: "#f5f6fa",
                          padding: "0.18rem 0.62rem",
                          borderRadius: "9999px",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {task.deadline}
                      </span>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </article>
    </section>
  );
}
