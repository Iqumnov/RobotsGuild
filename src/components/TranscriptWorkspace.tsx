import { CalendarClock, MessageSquareOff, Users, X, type LucideIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { SAMPLE_TRANSCRIPTS, type SampleTranscriptId } from "@shared/samples";
import { MAX_TRANSCRIPT_CHARS } from "@shared/schema";

interface TranscriptWorkspaceProps {
  transcript: string;
  validationError: string | null;
  isLoading: boolean;
  hasResults: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (value: string) => void;
  onSelectSample: (text: string) => void;
  onClear: () => void;
  onSubmit: () => void;
}

const SAMPLE_ICONS: Record<SampleTranscriptId, LucideIcon> = {
  "spec-example": CalendarClock,
  "no-tasks": MessageSquareOff,
  "product-sync": Users,
};

const MAX_TEXTAREA_HEIGHT = 380;
const MIN_TEXTAREA_HEIGHT = 54;

export function TranscriptWorkspace({
  transcript,
  validationError,
  isLoading,
  hasResults,
  textareaRef,
  onChange,
  onSelectSample,
  onClear,
  onSubmit,
}: TranscriptWorkspaceProps) {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [isScrollable, setIsScrollable] = useState(false);
  const [isScrolledToBottom, setIsScrolledToBottom] = useState(false);
  const [isWrapped, setIsWrapped] = useState(false);

  const trimmedLength = transcript.trim().length;
  const hasContent = trimmedLength > 0;
  const isOverLimit = trimmedLength > MAX_TRANSCRIPT_CHARS;
  const isMultiline = transcript.includes("\n") || transcript.length > 52 || isWrapped;

  useEffect(() => {
    const ta = textareaRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) return;

    let cancelled = false;

    const syncHeight = () => {
      if (cancelled) return;
      const width = ta.clientWidth;
      if (width > 0) {
        mirror.style.width = `${width}px`;
      }
      mirror.textContent = transcript
        ? transcript.endsWith("\n")
          ? `${transcript} `
          : transcript
        : " ";
      const measured = mirror.scrollHeight + 4;
      const targetHeight = Math.max(MIN_TEXTAREA_HEIGHT, Math.min(MAX_TEXTAREA_HEIGHT, measured));
      ta.style.height = `${targetHeight}px`;
      const scrollable = measured > MAX_TEXTAREA_HEIGHT;
      setIsScrollable(scrollable);
      setIsScrolledToBottom(
        !scrollable || ta.scrollTop + ta.clientHeight >= ta.scrollHeight - 4,
      );
      setIsWrapped(transcript.length > 0 && measured > 70);
    };

    syncHeight();

    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(syncHeight);
    }

    if (typeof ResizeObserver === "undefined") {
      return () => {
        cancelled = true;
      };
    }
    const observer = new ResizeObserver(syncHeight);
    observer.observe(ta);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [transcript, textareaRef]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (!isLoading) onSubmit();
    }
  };

  const pillLabel = validationError
    ? validationError
    : isOverLimit
      ? `${trimmedLength.toLocaleString("ru-RU")} / ${MAX_TRANSCRIPT_CHARS.toLocaleString("ru-RU")} симв.`
      : hasContent
        ? `${trimmedLength.toLocaleString("ru-RU")} симв.`
        : "";

  const pillColor = validationError
    ? "#991B1B"
    : isOverLimit
      ? "#92400E"
      : "#0a6e35";

  const pillBackground = validationError
    ? "rgba(254, 226, 226, 0.92)"
    : isOverLimit
      ? "rgba(254, 243, 199, 0.94)"
      : "rgba(15, 138, 68, 0.1)";

  return (
    <section
      id="primary-input-container"
      style={{
        background: "transparent",
        border: "none",
        padding: 0,
        margin: "0 auto",
        maxWidth: "760px",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-start",
        paddingTop:
          hasResults || isMultiline
            ? "clamp(0.75rem, 2vh, 1.5rem)"
            : "clamp(3rem, 15vh, 7.5rem)",
        transition: "padding-top 0.35s cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      {/* Subtle Type / Validation Pill */}
      <div
        style={{
          textAlign: "center",
          marginBottom: "0.75rem",
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          width: "100%",
          minHeight: "28px",
          opacity: hasContent || validationError ? 1 : 0,
          transform:
            hasContent || validationError
              ? "scale(1) translateY(0)"
              : "scale(0.92) translateY(-4px)",
          transition:
            "opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1), transform 0.28s cubic-bezier(0.16, 1, 0.3, 1)",
          pointerEvents: hasContent || validationError ? "auto" : "none",
        }}
      >
        <span
          id="transcript-status-pill"
          role={validationError ? "alert" : undefined}
          className="pq-font-brand"
          style={{
            fontSize: "0.75rem",
            color: pillColor,
            background: pillBackground,
            border: "none",
            padding: "0.22rem 0.72rem",
            borderRadius: "9999px",
            fontWeight: 500,
          }}
        >
          {pillLabel}
        </span>
      </div>

      {/* Borderless floating monospace transcript input */}
      <div
        onClick={() => textareaRef.current?.focus()}
        style={{
          position: "relative",
          width: "100%",
          maxWidth: "100%",
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          cursor: isLoading ? "not-allowed" : "text",
        }}
      >
        <label htmlFor="transcript-input" className="sr-only">
          Текст расшифровки встречи
        </label>

        <div
          ref={mirrorRef}
          aria-hidden="true"
          className="pq-font-mono"
          style={{
            position: "fixed",
            visibility: "hidden",
            opacity: 0,
            pointerEvents: "none",
            top: 0,
            left: 0,
            zIndex: -1,
            width: "min(760px, calc(100vw - 2rem))",
            padding: "0.8rem 0.5rem",
            fontSize: "clamp(16px, 2.2vw, 1.25rem)",
            fontWeight: 300,
            lineHeight: 1.6,
            letterSpacing: "-0.01em",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            overflowWrap: "anywhere",
          }}
        />

        <textarea
          ref={textareaRef}
          id="transcript-input"
          aria-invalid={Boolean(validationError || isOverLimit)}
          aria-describedby={validationError || isOverLimit ? "transcript-status-pill" : undefined}
          spellCheck={false}
          readOnly={isLoading}
          value={transcript}
          onChange={(e) => onChange(e.target.value)}
          onScroll={(e) => {
            const el = e.currentTarget;
            setIsScrolledToBottom(el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Вставьте расшифровку встречи..."
          className="pq-font-mono"
          style={{
            width: "100%",
            maxWidth: "100%",
            margin: "0 auto",
            background: "transparent",
            color: "#131628",
            border: "none",
            padding: isScrollable ? "0.8rem 0.5rem 2.2rem" : "0.8rem 0.5rem",
            maskImage:
              isScrollable && !isScrolledToBottom
                ? "linear-gradient(to bottom, #000 0%, #000 calc(100% - 62px), transparent 100%)"
                : "none",
            WebkitMaskImage:
              isScrollable && !isScrolledToBottom
                ? "linear-gradient(to bottom, #000 0%, #000 calc(100% - 62px), transparent 100%)"
                : "none",
            cursor: isLoading ? "not-allowed" : "text",
            fontSize: "clamp(16px, 2.2vw, 1.25rem)",
            fontWeight: 300,
            lineHeight: 1.6,
            letterSpacing: "-0.01em",
            textAlign: isMultiline ? "left" : "center",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            overflowWrap: "anywhere",
            resize: "none",
            overflowX: "hidden",
            overflowY: isScrollable ? "auto" : "hidden",
            height: `${MIN_TEXTAREA_HEIGHT}px`,
            outline: "none",
          }}
        />
      </div>

      {/* Primary action row: centered emerald CTA with AI-sparkle top-right corner + clear button */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
          alignItems: "center",
          width: "100%",
          marginTop: "1.25rem",
          gap: "0.9rem",
        }}
      >
        <div aria-hidden="true" />
        <div className={`rg-spark-btn-wrap${isLoading ? " is-loading" : ""}`}>
          <button
            id="btn-summarize"
            type="button"
            className="rg-spark-btn pq-font-brand"
            onClick={onSubmit}
            disabled={isLoading}
            aria-busy={isLoading}
            title="Разобрать (Ctrl/Cmd + Enter)"
          >
            {isLoading && (
              <svg
                className="pq-spinner"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-6.219-8.56" />
              </svg>
            )}
            <span>{isLoading ? "Разбираю..." : "Разобрать"}</span>
          </button>

          <svg
            className="rg-spark-star"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="rg-spark-grad" x1="15%" y1="10%" x2="85%" y2="90%">
                <stop offset="0%" stopColor="#17a655" />
                <stop offset="55%" stopColor="#0f8a44" />
                <stop offset="100%" stopColor="#0a6e35" />
              </linearGradient>
            </defs>
            <path
              d="M12 0.5C12 7.2 16.8 12 23.5 12C16.8 12 12 16.8 12 23.5C12 16.8 7.2 12 0.5 12C7.2 12 12 7.2 12 0.5Z"
              fill={isLoading ? "rgba(15, 138, 68, 0.58)" : "url(#rg-spark-grad)"}
            />
          </svg>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-start" }}>
          {transcript.length > 0 && !isLoading && (
            <button
              type="button"
              className="pq-scale-btn"
              onClick={onClear}
              title="Очистить"
              aria-label="Очистить"
              style={{
                height: "46px",
                width: "46px",
                flexShrink: 0,
                background: "transparent",
                border: "1px solid transparent",
                padding: 0,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#5b5f73",
                borderRadius: "8px",
              }}
            >
              <X size={20} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Demo transcript buttons placed cleanly UNDER the main CTA with accurate icons + short labels */}
      <div
        role="group"
        aria-label="Примеры расшифровок"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexWrap: "wrap",
          gap: "0.45rem",
          marginTop: "0.95rem",
          width: "100%",
        }}
      >
        {SAMPLE_TRANSCRIPTS.map((sample) => {
          const Icon = SAMPLE_ICONS[sample.id];
          return (
            <button
              key={sample.id}
              type="button"
              className="pq-scale-btn rg-sample-chip pq-font-brand"
              onClick={() => onSelectSample(sample.text)}
              disabled={isLoading}
              title={sample.hint}
              aria-label={`${sample.label}: ${sample.hint}`}
              style={{
                height: "32px",
                padding: "0 0.8rem",
                background: "rgba(255, 255, 255, 0.56)",
                border: "1px solid rgba(230, 231, 238, 0.92)",
                cursor: isLoading ? "not-allowed" : "pointer",
                opacity: isLoading ? 0.45 : 1,
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
                color: "#5b5f73",
                fontSize: "0.78rem",
                fontWeight: 500,
                borderRadius: "9999px",
                whiteSpace: "nowrap",
              }}
            >
              <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>{sample.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
