import {
  MEETING_BRIEF_JSON_SCHEMA,
  SYSTEM_PROMPT,
  parseAndNormalizeBrief,
  wrapTranscriptForPrompt,
  type MeetingBrief,
  type SummarizeErrorResponse,
  type SummarizeProvider,
} from "../shared/schema";
import {
  PayloadTooLargeError,
  parseContentLengthHeader,
  readUtf8WithLimit,
} from "./http";

export type LlmProvider = SummarizeProvider;
export type GeminiThinkingLevel = "minimal" | "low" | "medium" | "high";

export interface LlmConfig {
  provider: LlmProvider;
  model: string;
  apiKey: string;
  baseUrl?: string;
  thinkingLevel?: GeminiThinkingLevel;
  signal?: AbortSignal;
}

export interface LlmTarget {
  provider: LlmProvider;
  model: string;
  apiKey: string;
  baseUrl?: string;
  thinkingLevel?: GeminiThinkingLevel;
}

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
}

export interface LlmSummaryResult {
  brief: MeetingBrief;
  durationMs: number;
  provider: LlmProvider;
  model: string;
  attemptedModels: string[];
  usedFallback: boolean;
  usage?: LlmUsage;
}

const DEFAULT_MODELS: Record<LlmProvider, string> = {
  gemini: "gemini-helium",
  deepseek: "deepseek-chat",
  openai: "gpt-4.1-mini",
  anthropic: "claude-haiku-4-5-20251001",
};

const DEFAULT_BASE_URLS: Record<LlmProvider, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  deepseek: "https://api.deepseek.com/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
};

const PROVIDER_TIMEOUT_MS = 45_000;
const PRIMARY_TIMEOUT_WITH_FALLBACK_MS = 28_000;
const TOTAL_FALLBACK_TIMEOUT_MS = 50_000;
const MIN_FALLBACK_BUDGET_MS = 4_000;
const TRANSIENT_RETRY_BASE_MS = 500;
const TRANSIENT_RETRY_JITTER_MS = 300;
const MIN_RETRY_BUDGET_MS = 10_000;
const MAX_RETRY_AFTER_SEC = 3;
const MAX_FORWARD_RETRY_AFTER_SEC = 120;
const MAX_FALLBACK_MODELS = 4;
export const MAX_UPSTREAM_RESPONSE_BYTES = 256_000;
const MAX_COMPLETION_TOKENS = 1500;

export interface LlmErrorDetails {
  upstreamStatus?: number;
  reason?: string;
  causeName?: string;
  retryAfterSec?: number;
  model?: string;
  provider?: LlmProvider;
  attemptedModels?: string[];
}

export class LlmError extends Error {
  readonly code: SummarizeErrorResponse["error"]["code"];
  readonly status: number;
  readonly retryable: boolean;
  readonly upstreamStatus?: number;
  readonly reason?: string;
  readonly causeName?: string;
  readonly retryAfterSec?: number;
  readonly model?: string;
  readonly provider?: LlmProvider;
  readonly attemptedModels?: string[];

  constructor(
    code: SummarizeErrorResponse["error"]["code"],
    message: string,
    status: number,
    retryable: boolean,
    details?: number | LlmErrorDetails,
  ) {
    super(message);
    this.name = "LlmError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    if (typeof details === "number") {
      this.upstreamStatus = details;
    } else if (details) {
      this.upstreamStatus = details.upstreamStatus;
      this.reason = details.reason;
      this.causeName = details.causeName;
      this.retryAfterSec = details.retryAfterSec;
      this.model = details.model;
      this.provider = details.provider;
      this.attemptedModels = details.attemptedModels;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTransientRetryableStatus(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504;
}

export function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.min(MAX_FORWARD_RETRY_AFTER_SEC, Math.ceil(numeric));
  }
  const retryDateMs = Date.parse(trimmed);
  if (Number.isFinite(retryDateMs)) {
    const deltaSec = Math.ceil((retryDateMs - Date.now()) / 1000);
    if (deltaSec > 0) {
      return Math.min(MAX_FORWARD_RETRY_AFTER_SEC, deltaSec);
    }
  }
  return undefined;
}

function shouldSkipRetryForRetryAfter(retryAfterSec: number | undefined): boolean {
  return retryAfterSec !== undefined && retryAfterSec > MAX_RETRY_AFTER_SEC;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function combineAbortSignals(
  timeoutSignal: AbortSignal,
  clientSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  if (!clientSignal) {
    return { signal: timeoutSignal, cleanup: () => undefined };
  }
  if (typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([timeoutSignal, clientSignal]), cleanup: () => undefined };
  }

  const combined = new AbortController();
  const onAbort = () => combined.abort();
  if (timeoutSignal.aborted || clientSignal.aborted) {
    combined.abort();
    return { signal: combined.signal, cleanup: () => undefined };
  }
  timeoutSignal.addEventListener("abort", onAbort, { once: true });
  clientSignal.addEventListener("abort", onAbort, { once: true });
  return {
    signal: combined.signal,
    cleanup: () => {
      timeoutSignal.removeEventListener("abort", onAbort);
      clientSignal.removeEventListener("abort", onAbort);
    },
  };
}

function mapHttpError(
  provider: LlmProvider,
  model: string,
  status: number,
  retryAfterSec?: number,
): LlmError {
  const baseDetails: LlmErrorDetails = {
    upstreamStatus: status,
    reason: "http_error",
    retryAfterSec,
    provider,
    model,
  };
  const waitHint = retryAfterSec ? ` примерно через ${retryAfterSec} с` : " чуть позже";

  if (status === 401 || status === 403) {
    return new LlmError(
      "PROVIDER_ERROR",
      `Провайдер ${provider} отклонил ключ доступа. Проверьте переменную окружения LLM_API_KEY.`,
      502,
      false,
      baseDetails,
    );
  }
  if (status === 429) {
    return new LlmError(
      "RATE_LIMITED",
      `Провайдер ИИ временно ограничил число запросов. Повторите попытку${waitHint}.`,
      429,
      true,
      baseDetails,
    );
  }
  if (status === 400) {
    return new LlmError(
      "PROVIDER_ERROR",
      "Провайдер ИИ отклонил параметры запроса. Проверьте модель и конфигурацию сервера.",
      502,
      false,
      baseDetails,
    );
  }
  if (status === 404) {
    return new LlmError(
      "PROVIDER_ERROR",
      `Модель ${model} недоступна у провайдера ${provider}. Проверьте LLM_MODEL.`,
      502,
      false,
      baseDetails,
    );
  }
  if (status === 503) {
    return new LlmError(
      "PROVIDER_ERROR",
      `Сервис языковой модели временно перегружен. Повторите запрос${waitHint} — ваш текст сохранён.`,
      503,
      true,
      baseDetails,
    );
  }
  if (status >= 500) {
    return new LlmError(
      "PROVIDER_ERROR",
      `Сервис языковой модели временно недоступен. Повторите запрос${waitHint} — ваш текст сохранён.`,
      502,
      true,
      baseDetails,
    );
  }
  return new LlmError(
    "PROVIDER_ERROR",
    "Не удалось обработать запрос на стороне языковой модели. Попробуйте повторить — ваш текст сохранён.",
    502,
    true,
    baseDetails,
  );
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  provider: LlmProvider,
  model: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  allowInternalRetry: boolean,
  clientSignal?: AbortSignal,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const maxAttempts = allowInternalRetry ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (clientSignal?.aborted) {
      throw new LlmError(
        "PROVIDER_TIMEOUT",
        "Запрос был отменён клиентом.",
        499,
        true,
        { reason: "client_abort", provider, model },
      );
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new LlmError(
        "PROVIDER_TIMEOUT",
        "Языковая модель отвечает слишком долго. Попробуйте повторить запрос — ваш текст сохранён.",
        504,
        true,
        { reason: "timeout", provider, model },
      );
    }

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), remainingMs);
    const { signal, cleanup } = combineAbortSignals(timeoutController.signal, clientSignal);

    try {
      const response = await fetchImpl(url, { ...init, signal });
      if (!response.ok) {
        const retryAfterSec = parseRetryAfterSeconds(response.headers.get("retry-after"));
        await response.body?.cancel().catch(() => undefined);
        if (
          attempt + 1 < maxAttempts &&
          isTransientRetryableStatus(response.status) &&
          !shouldSkipRetryForRetryAfter(retryAfterSec) &&
          deadline - Date.now() >= MIN_RETRY_BUDGET_MS &&
          !clientSignal?.aborted
        ) {
          clearTimeout(timer);
          cleanup();
          const jitterMs = Math.floor(Math.random() * TRANSIENT_RETRY_JITTER_MS);
          await sleep(TRANSIENT_RETRY_BASE_MS + jitterMs, clientSignal);
          continue;
        }
        throw mapHttpError(provider, model, response.status, retryAfterSec);
      }

      const contentLength = parseContentLengthHeader(response.headers.get("content-length"));
      if (contentLength !== null && contentLength > MAX_UPSTREAM_RESPONSE_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        throw new LlmError(
          "INVALID_MODEL_OUTPUT",
          "Ответ языковой модели превысил допустимый размер. Попробуйте повторить запрос.",
          502,
          true,
          { reason: "response_too_large", provider, model },
        );
      }

      let rawBody: string;
      try {
        rawBody = await readUtf8WithLimit(response.body, MAX_UPSTREAM_RESPONSE_BYTES);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          throw new LlmError(
            "INVALID_MODEL_OUTPUT",
            "Ответ языковой модели превысил допустимый размер. Попробуйте повторить запрос.",
            502,
            true,
            { reason: "response_too_large", provider, model },
          );
        }
        if (err instanceof TypeError && !signal.aborted) {
          throw new LlmError(
            "PROVIDER_ERROR",
            "Сервис языковой модели вернул некорректный ответ. Попробуйте повторить — ваш текст сохранён.",
            502,
            true,
            { reason: "invalid_utf8", causeName: err.name, provider, model },
          );
        }
        throw err;
      }

      try {
        return JSON.parse(rawBody) as T;
      } catch (err) {
        throw new LlmError(
          "PROVIDER_ERROR",
          "Сервис языковой модели вернул некорректный ответ. Попробуйте повторить — ваш текст сохранён.",
          502,
          true,
          {
            reason: "invalid_json",
            causeName: err instanceof Error ? err.name : "SyntaxError",
            provider,
            model,
          },
        );
      }
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (clientSignal?.aborted) {
        throw new LlmError(
          "PROVIDER_TIMEOUT",
          "Запрос был отменён клиентом.",
          499,
          true,
          { reason: "client_abort", provider, model },
        );
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new LlmError(
          "PROVIDER_TIMEOUT",
          "Языковая модель отвечает слишком долго. Попробуйте повторить запрос — ваш текст сохранён.",
          504,
          true,
          { reason: "timeout", causeName: err.name, provider, model },
        );
      }
      if (
        attempt + 1 < maxAttempts &&
        deadline - Date.now() >= MIN_RETRY_BUDGET_MS &&
        !clientSignal?.aborted
      ) {
        clearTimeout(timer);
        cleanup();
        const jitterMs = Math.floor(Math.random() * TRANSIENT_RETRY_JITTER_MS);
        await sleep(TRANSIENT_RETRY_BASE_MS + jitterMs, clientSignal);
        continue;
      }
      throw new LlmError(
        "PROVIDER_ERROR",
        "Нет соединения с сервисом языковой модели. Проверьте сеть или повторите попытку.",
        502,
        true,
        {
          reason: "network_error",
          causeName: err instanceof Error ? err.name : "UnknownError",
          provider,
          model,
        },
      );
    } finally {
      clearTimeout(timer);
      cleanup();
    }
  }

  throw new LlmError(
    "PROVIDER_ERROR",
    "Сервис языковой модели временно недоступен. Повторите запрос чуть позже — ваш текст сохранён.",
    503,
    true,
    { reason: "retries_exhausted", provider, model },
  );
}

export function normalizeProvider(raw?: string): LlmProvider {
  const lower = (raw ?? "gemini").trim().toLowerCase();
  if (
    lower === "gemini" ||
    lower === "openai" ||
    lower === "anthropic" ||
    lower === "deepseek"
  ) {
    return lower;
  }
  if (raw && raw.trim().length > 0) {
    console.warn(
      JSON.stringify({ event: "invalid_llm_provider", fallback: "gemini" }),
    );
  }
  return "gemini";
}

export function normalizeThinkingLevel(raw?: string): GeminiThinkingLevel {
  const lower = (raw ?? "low").trim().toLowerCase();
  if (
    lower === "minimal" ||
    lower === "low" ||
    lower === "medium" ||
    lower === "high"
  ) {
    return lower;
  }
  if (raw && raw.trim().length > 0) {
    console.warn(
      JSON.stringify({ event: "invalid_thinking_level", fallback: "low" }),
    );
  }
  return "low";
}

export function resolveModel(provider: LlmProvider, rawModel?: string): string {
  const trimmed = rawModel?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_MODELS[provider];
}

export function parseFallbackModels(primaryModel: string, raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>([primaryModel]);
  const models: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    models.push(trimmed);
    if (models.length >= MAX_FALLBACK_MODELS) break;
  }
  return models;
}

function normalizeBaseUrl(provider: LlmProvider, model: string, raw?: string): string {
  const trimmed = raw?.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_BASE_URLS[provider];

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new LlmError(
      "PROVIDER_ERROR",
      "Некорректный адрес провайдера LLM_BASE_URL.",
      500,
      false,
      { reason: "invalid_base_url", provider, model },
    );
  }

  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new LlmError(
      "PROVIDER_ERROR",
      "LLM_BASE_URL должен использовать HTTPS.",
      500,
      false,
      { reason: "invalid_base_url", provider, model },
    );
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new LlmError(
      "PROVIDER_ERROR",
      "LLM_BASE_URL не должен содержать логин, пароль, query-параметры или фрагмент.",
      500,
      false,
      { reason: "invalid_base_url", provider, model },
    );
  }

  return trimmed;
}

interface GeminiInteractionsResponse {
  status?: unknown;
  steps?: unknown;
  usage?: unknown;
}

interface OpenAiCompatibleResponse {
  choices?: unknown;
}

interface AnthropicResponse {
  stop_reason?: unknown;
  content?: unknown;
}

function invalidModelPayloadError(provider: LlmProvider, model: string, reason: string): LlmError {
  return new LlmError(
    "INVALID_MODEL_OUTPUT",
    "Ответ языковой модели пришёл в некорректном формате. Попробуйте повторить запрос — ваш текст сохранён.",
    502,
    true,
    { reason, provider, model },
  );
}

function truncatedModelOutputError(provider: LlmProvider, model: string): LlmError {
  return new LlmError(
    "INVALID_MODEL_OUTPUT",
    "Ответ языковой модели не поместился в лимит длины. Попробуйте сократить расшифровку.",
    502,
    false,
    { reason: "truncated", provider, model },
  );
}

function blockedModelOutputError(provider: LlmProvider, model: string): LlmError {
  return new LlmError(
    "INVALID_MODEL_OUTPUT",
    "Языковая модель отказалась обрабатывать этот текст. Проверьте содержание расшифровки.",
    502,
    false,
    { reason: "blocked", provider, model },
  );
}

async function callSingleTarget(
  transcript: string,
  target: LlmTarget,
  timeoutMs: number,
  allowInternalRetry: boolean,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ brief: MeetingBrief; durationMs: number; usage?: LlmUsage }> {
  const startedAt = Date.now();
  const baseUrl = normalizeBaseUrl(target.provider, target.model, target.baseUrl);
  const userMessage = `Извлеки резюме и задачи из расшифровки ниже:\n${wrapTranscriptForPrompt(transcript)}`;

  let rawContent: string;
  let usage: LlmUsage | undefined;

  if (target.provider === "gemini") {
    const thinkingLevel = normalizeThinkingLevel(target.thinkingLevel);
    const payload = await fetchJsonWithTimeout<unknown>(
      `${baseUrl}/interactions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": target.apiKey,
        },
        body: JSON.stringify({
          model: target.model,
          system_instruction: SYSTEM_PROMPT,
          input: userMessage,
          generation_config: {
            thinking_level: thinkingLevel,
            max_output_tokens: MAX_COMPLETION_TOKENS,
          },
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: MEETING_BRIEF_JSON_SCHEMA,
          },
          store: false,
        }),
      },
      target.provider,
      target.model,
      timeoutMs,
      fetchImpl,
      allowInternalRetry,
      signal,
    );

    if (!isRecord(payload)) {
      throw invalidModelPayloadError(target.provider, target.model, "non_object_payload");
    }
    const typed = payload as GeminiInteractionsResponse;
    if (typeof typed.status === "string" && typed.status !== "completed") {
      throw new LlmError(
        "INVALID_MODEL_OUTPUT",
        "Модель не завершила разбор ответа. Попробуйте повторить запрос — ваш текст сохранён.",
        502,
        true,
        { reason: "incomplete_status", provider: target.provider, model: target.model },
      );
    }

    const steps = Array.isArray(typed.steps) ? typed.steps : [];
    const modelSteps = steps.filter(
      (step): step is Record<string, unknown> =>
        isRecord(step) && step.type === "model_output",
    );
    const lastStep = modelSteps[modelSteps.length - 1];
    const parts = Array.isArray(lastStep?.content) ? lastStep.content : [];
    rawContent = parts
      .filter(
        (part): part is { type: string; text: string } =>
          isRecord(part) && part.type === "text" && typeof part.text === "string",
      )
      .map((part) => part.text)
      .join("");

    if (isRecord(typed.usage)) {
      usage = {
        inputTokens:
          typeof typed.usage.total_input_tokens === "number"
            ? typed.usage.total_input_tokens
            : undefined,
        outputTokens:
          typeof typed.usage.total_output_tokens === "number"
            ? typed.usage.total_output_tokens
            : undefined,
        thoughtTokens:
          typeof typed.usage.total_thought_tokens === "number"
            ? typed.usage.total_thought_tokens
            : undefined,
      };
    }
  } else if (target.provider === "anthropic") {
    const payload = await fetchJsonWithTimeout<unknown>(
      `${baseUrl}/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": target.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: target.model,
          max_tokens: MAX_COMPLETION_TOKENS,
          temperature: 0,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: userMessage }],
        }),
      },
      target.provider,
      target.model,
      timeoutMs,
      fetchImpl,
      allowInternalRetry,
      signal,
    );

    if (!isRecord(payload)) {
      throw invalidModelPayloadError(target.provider, target.model, "non_object_payload");
    }
    const typed = payload as AnthropicResponse;
    if (typed.stop_reason === "max_tokens") {
      throw truncatedModelOutputError(target.provider, target.model);
    }
    if (typed.stop_reason === "refusal") {
      throw blockedModelOutputError(target.provider, target.model);
    }

    const blocks = Array.isArray(typed.content) ? typed.content : [];
    rawContent = blocks
      .filter(
        (block): block is { type: string; text: string } =>
          isRecord(block) && block.type === "text" && typeof block.text === "string",
      )
      .map((block) => block.text)
      .join("");
  } else {
    const payload = await fetchJsonWithTimeout<unknown>(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${target.apiKey}`,
        },
        body: JSON.stringify({
          model: target.model,
          max_tokens: MAX_COMPLETION_TOKENS,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userMessage },
          ],
        }),
      },
      target.provider,
      target.model,
      timeoutMs,
      fetchImpl,
      allowInternalRetry,
      signal,
    );

    if (!isRecord(payload)) {
      throw invalidModelPayloadError(target.provider, target.model, "non_object_payload");
    }
    const typed = payload as OpenAiCompatibleResponse;
    const firstChoice =
      Array.isArray(typed.choices) && isRecord(typed.choices[0])
        ? typed.choices[0]
        : undefined;
    if (firstChoice?.finish_reason === "length") {
      throw truncatedModelOutputError(target.provider, target.model);
    }
    if (firstChoice?.finish_reason === "content_filter") {
      throw blockedModelOutputError(target.provider, target.model);
    }
    const message = isRecord(firstChoice?.message) ? firstChoice.message : undefined;
    rawContent = typeof message?.content === "string" ? message.content : "";
  }

  if (!rawContent || !rawContent.trim()) {
    throw new LlmError(
      "INVALID_MODEL_OUTPUT",
      "Модель вернула пустой ответ. Попробуйте повторить запрос — ваш текст сохранён.",
      502,
      true,
      { reason: "empty_output", provider: target.provider, model: target.model },
    );
  }

  try {
    const brief = parseAndNormalizeBrief(rawContent);
    return { brief, durationMs: Date.now() - startedAt, usage };
  } catch (err) {
    throw new LlmError(
      "INVALID_MODEL_OUTPUT",
      "Ответ языковой модели пришёл в некорректном формате. Попробуйте повторить запрос — ваш текст сохранён.",
      502,
      true,
      {
        reason: "invalid_schema",
        causeName: err instanceof Error ? err.name : "Error",
        provider: target.provider,
        model: target.model,
      },
    );
  }
}

function isSameCredentialFatal(err: LlmError): boolean {
  return (
    err.upstreamStatus === 401 ||
    err.upstreamStatus === 403 ||
    err.reason === "invalid_base_url"
  );
}

function isTerminalError(err: LlmError): boolean {
  return err.status === 499 || err.reason === "truncated" || err.reason === "blocked";
}

export async function summarizeWithFallback(
  transcript: string,
  targets: LlmTarget[],
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmSummaryResult> {
  if (targets.length === 0) {
    throw new LlmError(
      "MISSING_API_KEY",
      "На сервере пока не задан LLM_API_KEY.",
      503,
      true,
      { reason: "no_targets" },
    );
  }

  const startedAt = Date.now();
  const hasMultipleTargets = targets.length > 1;
  const totalDeadline =
    startedAt + (hasMultipleTargets ? TOTAL_FALLBACK_TIMEOUT_MS : PROVIDER_TIMEOUT_MS);
  const attemptedModels: string[] = [];
  let lastError: LlmError | null = null;
  let maxRetryAfterSec: number | undefined;

  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    if (signal?.aborted) {
      throw new LlmError(
        "PROVIDER_TIMEOUT",
        "Запрос был отменён клиентом.",
        499,
        true,
        { reason: "client_abort", provider: target.provider, model: target.model, attemptedModels },
      );
    }

    const remainingTotal = totalDeadline - Date.now();
    if (i > 0 && remainingTotal < MIN_FALLBACK_BUDGET_MS) {
      break;
    }

    const hasNext = i + 1 < targets.length;
    const perTargetTimeout = hasNext
      ? Math.min(PRIMARY_TIMEOUT_WITH_FALLBACK_MS, remainingTotal)
      : Math.min(PROVIDER_TIMEOUT_MS, remainingTotal);

    attemptedModels.push(target.model);

    try {
      const result = await callSingleTarget(
        transcript,
        target,
        perTargetTimeout,
        !hasMultipleTargets,
        fetchImpl,
        signal,
      );
      return {
        brief: result.brief,
        durationMs: Date.now() - startedAt,
        provider: target.provider,
        model: target.model,
        attemptedModels,
        usedFallback: i > 0,
        usage: result.usage,
      };
    } catch (err) {
      const llmErr =
        err instanceof LlmError
          ? err
          : new LlmError(
              "PROVIDER_ERROR",
              "Не удалось обработать запрос на стороне языковой модели.",
              502,
              true,
              {
                reason: "unexpected_error",
                causeName: err instanceof Error ? err.name : "UnknownError",
                provider: target.provider,
                model: target.model,
              },
            );

      lastError = llmErr;
      if (llmErr.retryAfterSec !== undefined) {
        maxRetryAfterSec =
          maxRetryAfterSec === undefined
            ? llmErr.retryAfterSec
            : Math.max(maxRetryAfterSec, llmErr.retryAfterSec);
      }

      if (isTerminalError(llmErr)) {
        throw new LlmError(llmErr.code, llmErr.message, llmErr.status, llmErr.retryable, {
          upstreamStatus: llmErr.upstreamStatus,
          reason: llmErr.reason,
          causeName: llmErr.causeName,
          retryAfterSec: llmErr.retryAfterSec,
          provider: target.provider,
          model: target.model,
          attemptedModels,
        });
      }

      // Skip remaining targets sharing the exact same rejected API key / base URL.
      if (isSameCredentialFatal(llmErr)) {
        while (
          i + 1 < targets.length &&
          targets[i + 1].provider === target.provider &&
          targets[i + 1].apiKey === target.apiKey
        ) {
          i += 1;
        }
      }

      if (i + 1 < targets.length) {
        console.warn(
          JSON.stringify({
            event: "summarize_fallback_switch",
            fromProvider: target.provider,
            fromModel: target.model,
            nextProvider: targets[i + 1].provider,
            nextModel: targets[i + 1].model,
            reason: llmErr.reason,
            upstreamStatus: llmErr.upstreamStatus,
            causeName: llmErr.causeName,
          }),
        );
      }
    }
  }

  const finalErr =
    lastError ??
    new LlmError(
      "PROVIDER_ERROR",
      "Сервис языковой модели временно недоступен. Повторите запрос чуть позже — ваш текст сохранён.",
      503,
      true,
      { reason: "all_targets_failed" },
    );

  throw new LlmError(finalErr.code, finalErr.message, finalErr.status, finalErr.retryable, {
    upstreamStatus: finalErr.upstreamStatus,
    reason: finalErr.reason,
    causeName: finalErr.causeName,
    retryAfterSec: maxRetryAfterSec ?? finalErr.retryAfterSec,
    provider: finalErr.provider,
    model: finalErr.model,
    attemptedModels,
  });
}

export async function summarizeWithLlm(
  transcript: string,
  config: LlmConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ brief: MeetingBrief; durationMs: number; usage?: LlmUsage }> {
  const result = await summarizeWithFallback(
    transcript,
    [
      {
        provider: config.provider,
        model: config.model,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        thinkingLevel: config.thinkingLevel,
      },
    ],
    config.signal,
    fetchImpl,
  );
  return { brief: result.brief, durationMs: result.durationMs, usage: result.usage };
}
