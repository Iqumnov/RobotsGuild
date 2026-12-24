import {
  MEETING_BRIEF_JSON_SCHEMA,
  SYSTEM_PROMPT,
  parseAndNormalizeBrief,
  wrapTranscriptForPrompt,
  type MeetingBrief,
  type SummarizeErrorResponse,
  type SummarizeProvider,
} from "../shared/schema";
import { PayloadTooLargeError, readUtf8WithLimit } from "./http";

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

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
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
const TRANSIENT_RETRY_BASE_MS = 500;
const TRANSIENT_RETRY_JITTER_MS = 300;
const MIN_RETRY_BUDGET_MS = 10_000;
const MAX_RETRY_AFTER_SEC = 3;
export const MAX_UPSTREAM_RESPONSE_BYTES = 256_000;
const MAX_COMPLETION_TOKENS = 1500;

export class LlmError extends Error {
  readonly code: SummarizeErrorResponse["error"]["code"];
  readonly status: number;
  readonly retryable: boolean;
  readonly upstreamStatus?: number;

  constructor(
    code: SummarizeErrorResponse["error"]["code"],
    message: string,
    status: number,
    retryable: boolean,
    upstreamStatus?: number,
  ) {
    super(message);
    this.name = "LlmError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.upstreamStatus = upstreamStatus;
  }
}

function isTransientRetryableStatus(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504;
}

function shouldSkipRetryForRetryAfter(header: string | null): boolean {
  if (!header) return false;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > MAX_RETRY_AFTER_SEC) {
    return true;
  }
  const retryDateMs = Date.parse(header);
  if (Number.isFinite(retryDateMs) && retryDateMs - Date.now() > MAX_RETRY_AFTER_SEC * 1000) {
    return true;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function mapHttpError(provider: LlmProvider, status: number): LlmError {
  if (status === 401 || status === 403) {
    return new LlmError(
      "PROVIDER_ERROR",
      `Провайдер ${provider} отклонил ключ доступа. Проверьте переменную окружения LLM_API_KEY.`,
      502,
      false,
      status,
    );
  }
  if (status === 429) {
    return new LlmError(
      "RATE_LIMITED",
      "Провайдер ИИ временно ограничил число запросов. Подождите пару секунд и повторите попытку.",
      429,
      true,
      status,
    );
  }
  if (status === 400) {
    return new LlmError(
      "PROVIDER_ERROR",
      "Провайдер ИИ отклонил параметры запроса. Проверьте модель и конфигурацию сервера.",
      502,
      false,
      status,
    );
  }
  if (status >= 500) {
    return new LlmError(
      "PROVIDER_ERROR",
      "Сервис языковой модели временно недоступен. Повторите запрос чуть позже — ваш текст сохранён.",
      502,
      true,
      status,
    );
  }
  return new LlmError(
    "PROVIDER_ERROR",
    "Не удалось обработать запрос на стороне языковой модели. Попробуйте повторить — ваш текст сохранён.",
    502,
    true,
    status,
  );
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  provider: LlmProvider,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  clientSignal?: AbortSignal,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (clientSignal?.aborted) {
      throw new LlmError(
        "PROVIDER_TIMEOUT",
        "Запрос был отменён клиентом.",
        499,
        true,
      );
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new LlmError(
        "PROVIDER_TIMEOUT",
        "Языковая модель отвечает слишком долго. Попробуйте повторить запрос — ваш текст сохранён.",
        504,
        true,
      );
    }

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), remainingMs);
    const { signal, cleanup } = combineAbortSignals(timeoutController.signal, clientSignal);

    try {
      const response = await fetchImpl(url, { ...init, signal });
      if (!response.ok) {
        const retryAfter = response.headers.get("retry-after");
        await response.body?.cancel().catch(() => undefined);
        if (
          attempt === 0 &&
          isTransientRetryableStatus(response.status) &&
          !shouldSkipRetryForRetryAfter(retryAfter) &&
          deadline - Date.now() >= MIN_RETRY_BUDGET_MS &&
          !clientSignal?.aborted
        ) {
          clearTimeout(timer);
          cleanup();
          const jitterMs = Math.floor(Math.random() * TRANSIENT_RETRY_JITTER_MS);
          await sleep(TRANSIENT_RETRY_BASE_MS + jitterMs);
          continue;
        }
        throw mapHttpError(provider, response.status);
      }

      const contentLength = Number(response.headers.get("content-length") ?? "");
      if (Number.isFinite(contentLength) && contentLength > MAX_UPSTREAM_RESPONSE_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        throw new LlmError(
          "INVALID_MODEL_OUTPUT",
          "Ответ языковой модели превысил допустимый размер. Попробуйте повторить запрос.",
          502,
          true,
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
          );
        }
        throw err;
      }

      try {
        return JSON.parse(rawBody) as T;
      } catch {
        throw new LlmError(
          "PROVIDER_ERROR",
          "Сервис языковой модели вернул некорректный ответ. Попробуйте повторить — ваш текст сохранён.",
          502,
          true,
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
        );
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new LlmError(
          "PROVIDER_TIMEOUT",
          "Языковая модель отвечает слишком долго. Попробуйте повторить запрос — ваш текст сохранён.",
          504,
          true,
        );
      }
      throw new LlmError(
        "PROVIDER_ERROR",
        "Нет соединения с сервисом языковой модели. Проверьте сеть или повторите попытку.",
        502,
        true,
      );
    } finally {
      clearTimeout(timer);
      cleanup();
    }
  }

  throw new LlmError(
    "PROVIDER_ERROR",
    "Сервис языковой модели временно недоступен. Повторите запрос чуть позже — ваш текст сохранён.",
    502,
    true,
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
  return "low";
}

export function resolveModel(provider: LlmProvider, rawModel?: string): string {
  const trimmed = rawModel?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_MODELS[provider];
}

function normalizeBaseUrl(provider: LlmProvider, raw?: string): string {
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
    );
  }

  return trimmed;
}

interface GeminiInteractionsResponse {
  status?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  }>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_thought_tokens?: number;
  };
}

interface OpenAiCompatibleResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

interface AnthropicResponse {
  content?: Array<{
    type?: string;
    text?: string;
  }>;
}

export async function summarizeWithLlm(
  transcript: string,
  config: LlmConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ brief: MeetingBrief; durationMs: number; usage?: LlmUsage }> {
  const startedAt = Date.now();
  const baseUrl = normalizeBaseUrl(config.provider, config.baseUrl);
  const userMessage = `Извлеки резюме и задачи из расшифровки ниже:\n${wrapTranscriptForPrompt(transcript)}`;

  let rawContent: string;
  let usage: LlmUsage | undefined;

  if (config.provider === "gemini") {
    const thinkingLevel = normalizeThinkingLevel(config.thinkingLevel);
    const payload = await fetchJsonWithTimeout<GeminiInteractionsResponse>(
      `${baseUrl}/interactions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": config.apiKey,
        },
        body: JSON.stringify({
          model: config.model,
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
      config.provider,
      PROVIDER_TIMEOUT_MS,
      fetchImpl,
      config.signal,
    );

    if (payload.status && payload.status !== "completed") {
      throw new LlmError(
        "INVALID_MODEL_OUTPUT",
        "Модель не завершила разбор ответа. Попробуйте повторить запрос — ваш текст сохранён.",
        502,
        true,
      );
    }

    const modelSteps = (payload.steps ?? []).filter(
      (step) => step.type === "model_output",
    );
    const lastStep = modelSteps[modelSteps.length - 1];
    rawContent = (lastStep?.content ?? [])
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text ?? "")
      .join("");

    if (payload.usage) {
      usage = {
        inputTokens: payload.usage.total_input_tokens,
        outputTokens: payload.usage.total_output_tokens,
        thoughtTokens: payload.usage.total_thought_tokens,
      };
    }
  } else if (config.provider === "anthropic") {
    const payload = await fetchJsonWithTimeout<AnthropicResponse>(
      `${baseUrl}/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: MAX_COMPLETION_TOKENS,
          temperature: 0,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: userMessage }],
        }),
      },
      config.provider,
      PROVIDER_TIMEOUT_MS,
      fetchImpl,
      config.signal,
    );

    rawContent = (payload.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("");
  } else {
    const payload = await fetchJsonWithTimeout<OpenAiCompatibleResponse>(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: MAX_COMPLETION_TOKENS,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userMessage },
          ],
        }),
      },
      config.provider,
      PROVIDER_TIMEOUT_MS,
      fetchImpl,
      config.signal,
    );

    rawContent = payload.choices?.[0]?.message?.content ?? "";
  }

  if (!rawContent || !rawContent.trim()) {
    throw new LlmError(
      "INVALID_MODEL_OUTPUT",
      "Модель вернула пустой ответ. Попробуйте повторить запрос — ваш текст сохранён.",
      502,
      true,
    );
  }

  try {
    const brief = parseAndNormalizeBrief(rawContent);
    return { brief, durationMs: Date.now() - startedAt, usage };
  } catch {
    throw new LlmError(
      "INVALID_MODEL_OUTPUT",
      "Ответ языковой модели пришёл в некорректном формате. Попробуйте повторить запрос — ваш текст сохранён.",
      502,
      true,
    );
  }
}
