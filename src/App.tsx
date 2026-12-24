import { useEffect, useRef, useState } from "react";
import {
  validateTranscriptClient,
  type MeetingBrief,
  type SummarizeApiResponse,
  type SummarizeSuccessResponse,
} from "@shared/schema";
import { ErrorState, LoadingState } from "./components/StatusStates";
import { SummaryResults } from "./components/SummaryResults";
import { TranscriptWorkspace } from "./components/TranscriptWorkspace";

type ViewState =
  | { status: "idle" }
  | { status: "loading"; inputChars: number }
  | {
      status: "success";
      brief: MeetingBrief;
      meta: SummarizeSuccessResponse["meta"];
      submittedTranscript: string;
    }
  | { status: "error"; message: string; retryable: boolean };

const CLIENT_TIMEOUT_MS = 60_000;

function isValidSuccessPayload(payload: unknown): payload is SummarizeSuccessResponse {
  if (!payload || typeof payload !== "object") return false;
  const obj = payload as Record<string, unknown>;
  if (obj.ok !== true || !obj.data || typeof obj.data !== "object") return false;
  if (!obj.meta || typeof obj.meta !== "object") return false;
  const data = obj.data as Record<string, unknown>;
  const meta = obj.meta as Record<string, unknown>;
  return (
    typeof data.summary === "string" &&
    Array.isArray(data.tasks) &&
    typeof meta.durationMs === "number" &&
    Number.isFinite(meta.durationMs)
  );
}

function fallbackHttpMessage(status: number): string {
  if (status === 429) {
    return "Слишком много запросов подряд. Подождите немного и повторите попытку.";
  }
  if (status === 504) {
    return "Сервер отвечает слишком долго. Попробуйте повторить запрос — ваш текст сохранён.";
  }
  if (status === 413) {
    return "Запрос слишком большой. Сократите расшифровку и попробуйте снова.";
  }
  return "Сервер вернул ошибку при обработке текста. Попробуйте повторить.";
}

export function App() {
  const [transcript, setTranscript] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [view, setView] = useState<ViewState>({ status: "idle" });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const resultsAnchorRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const cancelInFlight = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightRef.current = false;
  };

  useEffect(() => {
    return () => cancelInFlight();
  }, []);

  useEffect(() => {
    if (view.status !== "loading" && view.status !== "success") return;
    const anchor = resultsAnchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    if (rect.top <= window.innerHeight * 0.72) return;
    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    anchor.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "nearest" });
  }, [view.status]);

  const hasResults =
    view.status === "success" || view.status === "loading" || view.status === "error";
  const isResultStale =
    view.status === "success" && transcript.trim() !== view.submittedTranscript;

  const handleChange = (value: string) => {
    setTranscript(value);
    if (validationError) setValidationError(null);
  };

  const handleSelectSample = (text: string) => {
    cancelInFlight();
    setTranscript(text);
    setValidationError(null);
    setView({ status: "idle" });
    textareaRef.current?.focus();
  };

  const handleClear = () => {
    cancelInFlight();
    setTranscript("");
    setValidationError(null);
    setView({ status: "idle" });
    textareaRef.current?.focus();
  };

  const handleCancel = () => {
    cancelInFlight();
    setView({ status: "idle" });
    textareaRef.current?.focus();
  };

  const runSummarize = async () => {
    if (inFlightRef.current) return;

    const check = validateTranscriptClient(transcript);
    if (!check.ok) {
      setValidationError(check.message);
      if (view.status === "success") {
        setView({ status: "idle" });
      }
      textareaRef.current?.focus();
      return;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timerId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_TIMEOUT_MS);

    abortRef.current = controller;
    inFlightRef.current = true;
    setValidationError(null);
    setView({ status: "loading", inputChars: check.value.length });

    try {
      const response = await fetch("/api/summarize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transcript: check.value }),
        signal: controller.signal,
      });

      let payload: SummarizeApiResponse | null = null;
      try {
        payload = (await response.json()) as SummarizeApiResponse;
      } catch {
        payload = null;
      }

      if (controller.signal.aborted) return;

      if (!response.ok || !payload || !payload.ok) {
        const message =
          payload && !payload.ok && payload.error?.message
            ? payload.error.message
            : fallbackHttpMessage(response.status);
        const retryable =
          payload && !payload.ok
            ? payload.error.retryable
            : response.status === 429 || response.status >= 500;
        setView({ status: "error", message, retryable });
        return;
      }

      if (!isValidSuccessPayload(payload)) {
        setView({
          status: "error",
          message: "Сервер вернул некорректный ответ. Попробуйте повторить — ваш текст сохранён.",
          retryable: true,
        });
        return;
      }

      setView({
        status: "success",
        brief: payload.data,
        meta: payload.meta,
        submittedTranscript: check.value,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        if (timedOut) {
          setView({
            status: "error",
            message: "Запрос занял слишком много времени. Попробуйте повторить — ваш текст сохранён.",
            retryable: true,
          });
        }
        return;
      }

      setView({
        status: "error",
        message: "Нет соединения с сервером. Проверьте сеть и повторите попытку.",
        retryable: true,
      });
    } finally {
      window.clearTimeout(timerId);
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current = false;
      }
    }
  };

  return (
    <>
      <div className="pq-bg-light" aria-hidden="true" />

      <div
        style={{
          position: "relative",
          zIndex: 1,
          minHeight: "100dvh",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          padding: "clamp(2rem, 5vh, 3.25rem) 1rem 4rem",
        }}
      >
        <header
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            width: "100%",
            marginBottom: hasResults ? "0.75rem" : "0",
            transition: "margin-bottom 0.35s cubic-bezier(0.16, 1, 0.3, 1)",
          }}
        >
          <h1 className="sr-only">
            MeetingBrief — резюме и задачи из расшифровки встреч
          </h1>

          <button
            id="btn-logo-toggle"
            type="button"
            className="pq-scale-btn"
            onClick={handleClear}
            aria-label="Robots Guild — сбросить форму"
            title="Сбросить форму"
            style={{
              background: "transparent",
              border: "none",
              padding: "6px 10px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "10px",
            }}
          >
            <img
              src="/rg-logo.png"
              alt=""
              width={393}
              height={84}
              style={{
                height: "24px",
                width: "auto",
                display: "block",
                opacity: 0.92,
              }}
            />
          </button>
        </header>

        <main style={{ width: "100%", maxWidth: "760px" }}>
          <TranscriptWorkspace
            transcript={transcript}
            validationError={validationError}
            isLoading={view.status === "loading"}
            hasResults={hasResults}
            textareaRef={textareaRef}
            onChange={handleChange}
            onSelectSample={handleSelectSample}
            onClear={handleClear}
            onCancel={handleCancel}
            onSubmit={runSummarize}
          />

          <div ref={resultsAnchorRef}>
            {view.status === "loading" && <LoadingState inputChars={view.inputChars} />}
            {view.status === "error" && (
              <ErrorState
                message={view.message}
                retryable={view.retryable}
                onRetry={runSummarize}
              />
            )}
            {view.status === "success" && (
              <SummaryResults
                brief={view.brief}
                meta={view.meta}
                isStale={isResultStale}
              />
            )}
          </div>
        </main>
      </div>
    </>
  );
}
