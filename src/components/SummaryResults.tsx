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
  isStale?: boolean;
}

function formatTaskCount(count: number): string {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 14) return `${count} задач`;
  if (last === 1) return `${count} задача`;
  if (last >= 2 && last <= 4) return `${count} задачи`;
  return `${count} задач`;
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

export function SummaryResults({ brief, meta, isStale = false }: SummaryResultsProps) {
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
        opacity: isStale ? 0.62 : 1,
        transition: "opacity 0.25s ease",
      }}
    >
      {/* Summary card */}
      <article className="pq-glass-card" style={{ padding: "1.6rem 1.8rem" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.4rem 0.75rem",
            marginBottom: "0.85rem",
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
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

            {isStale && (
              <span
                className="pq-font-brand"
                title="Текст расшифровки изменён — нажмите «Разобрать», чтобы обновить результат"
                style={{
                  fontSize: "0.68rem",
                  fontWeight: 500,
                  color: "#5b5f73",
                  background: "#f5f6fa",
                  border: "1px solid #e6e7ee",
                  padding: "0.12rem 0.5rem",
                  borderRadius: "9999px",
                }}
              >
                Текст изменён
              </span>
            )}
          </div>

          <button
            id="btn-copy-md"
            type="button"
            className="pq-scale-btn rg-copy-btn pq-font-brand"
            onClick={handleCopy}
            title={copyLabel}
            aria-label={copyLabel}
            style={{
              background: "transparent",
              border: "none",
              padding: "0.28rem 0.52rem",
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
            {copyState === "copied" ? (
              <Check size={14} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Copy size={14} strokeWidth={1.85} aria-hidden="true" />
            )}
            <span>
              {copyState === "copied"
                ? "Скопировано"
                : copyState === "error"
                  ? "Ошибка"
                  : "Markdown"}
            </span>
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
            {formatTaskCount(brief.tasks.length)} · {safeDurationSec} с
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
