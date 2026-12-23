import {
  MAX_TRANSCRIPT_CHARS,
  summarizeRequestSchema,
  type SummarizeErrorResponse,
  type SummarizeSuccessResponse,
} from "../shared/schema";
import {
  LlmError,
  normalizeProvider,
  normalizeThinkingLevel,
  resolveModel,
  summarizeWithLlm,
} from "./llm";
import { MemoryRateLimiter } from "./rateLimit";

export type WorkerEnv = Omit<
  Env,
  "LLM_API_KEY" | "LLM_PROVIDER" | "LLM_MODEL" | "LLM_THINKING_LEVEL" | "RATE_LIMITER"
> & {
  LLM_PROVIDER?: string;
  LLM_MODEL?: string;
  LLM_THINKING_LEVEL?: string;
  LLM_API_KEY?: string;
  LLM_BASE_URL?: string;
  RATE_LIMITER?: RateLimit;
};

const MAX_BODY_BYTES = MAX_TRANSCRIPT_CHARS * 6 + 2_048;
const fallbackRateLimiter = new MemoryRateLimiter();

class PayloadTooLargeError extends Error {
  constructor() {
    super("PAYLOAD_TOO_LARGE");
  }
}

const API_SECURITY_HEADERS: Record<string, string> = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

function jsonResponse(
  body: SummarizeSuccessResponse | SummarizeErrorResponse | Record<string, unknown>,
  status: number,
  requestId: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...API_SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      "x-request-id": requestId,
      ...extraHeaders,
    },
  });
}

function errorResponse(
  code: SummarizeErrorResponse["error"]["code"],
  message: string,
  status: number,
  retryable: boolean,
  requestId: string,
  extraHeaders?: Record<string, string>,
): Response {
  return jsonResponse(
    { ok: false, error: { code, message, retryable } },
    status,
    requestId,
    extraHeaders,
  );
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function isAllowedOrigin(request: Request, requestUrl: URL): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    return true;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  if (parsedOrigin.origin === requestUrl.origin) {
    return true;
  }

  // Allow Vite dev proxy calling local wrangler dev across localhost ports
  if (isLoopbackHost(requestUrl.hostname) && isLoopbackHost(parsedOrigin.hostname)) {
    return true;
  }

  return false;
}

async function readUtf8BodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<string> {
  if (!request.body) return "";

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new PayloadTooLargeError();
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

async function checkRateLimit(
  request: Request,
  env: WorkerEnv,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const clientKey =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local";

  if (env.RATE_LIMITER) {
    const outcome = await env.RATE_LIMITER.limit({ key: `summarize:${clientKey}` });
    return {
      allowed: outcome.success,
      retryAfterSec: outcome.success ? 0 : 60,
    };
  }

  // Fallback for local unit tests without Cloudflare Rate Limiting binding
  return fallbackRateLimiter.check(clientKey);
}

async function handleSummarize(
  request: Request,
  requestUrl: URL,
  env: WorkerEnv,
  requestId: string,
  fetchImpl: typeof fetch,
): Promise<Response> {
  if (request.method !== "POST") {
    return errorResponse("NOT_FOUND", "Метод не поддерживается.", 405, false, requestId, {
      allow: "POST",
    });
  }

  if (!isAllowedOrigin(request, requestUrl)) {
    return errorResponse(
      "FORBIDDEN_ORIGIN",
      "Запрос с этого источника не разрешён.",
      403,
      false,
      requestId,
    );
  }

  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return errorResponse(
      "UNSUPPORTED_MEDIA_TYPE",
      "Ожидается заголовок Content-Type: application/json.",
      415,
      false,
      requestId,
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return errorResponse(
        "PAYLOAD_TOO_LARGE",
        "Запрос слишком большой. Сократите расшифровку и попробуйте снова.",
        413,
        false,
        requestId,
      );
    }
  }

  const rate = await checkRateLimit(request, env);
  if (!rate.allowed) {
    console.warn(
      JSON.stringify({
        event: "summarize_rate_limited",
        requestId,
      }),
    );
    return errorResponse(
      "RATE_LIMITED",
      "Слишком много запросов подряд. Подождите немного и повторите попытку.",
      429,
      true,
      requestId,
      { "retry-after": String(rate.retryAfterSec) },
    );
  }

  let bodyRaw: string;
  try {
    bodyRaw = await readUtf8BodyWithLimit(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse(
        "PAYLOAD_TOO_LARGE",
        "Запрос слишком большой. Сократите расшифровку и попробуйте снова.",
        413,
        false,
        requestId,
      );
    }
    return errorResponse(
      "INVALID_INPUT",
      "Не удалось прочитать тело запроса в кодировке UTF-8.",
      400,
      false,
      requestId,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(bodyRaw);
  } catch {
    return errorResponse(
      "INVALID_INPUT",
      "Ожидается корректный JSON с полем transcript.",
      400,
      false,
      requestId,
    );
  }

  const validated = summarizeRequestSchema.safeParse(parsedJson);
  if (!validated.success) {
    return errorResponse(
      "INVALID_INPUT",
      validated.error.issues[0]?.message ?? "Некорректный текст расшифровки.",
      400,
      false,
      requestId,
    );
  }

  const provider = normalizeProvider(env.LLM_PROVIDER);
  const model = resolveModel(provider, env.LLM_MODEL);
  const thinkingLevel =
    provider === "gemini" ? normalizeThinkingLevel(env.LLM_THINKING_LEVEL) : undefined;
  const apiKey = env.LLM_API_KEY?.trim();

  if (!apiKey) {
    console.error(
      JSON.stringify({
        event: "summarize_missing_api_key",
        requestId,
        provider,
        model,
      }),
    );
    return errorResponse(
      "MISSING_API_KEY",
      "На сервере пока не задан LLM_API_KEY. Добавьте ключ в .dev.vars (локально) или через секрет Cloudflare Worker.",
      503,
      true,
      requestId,
    );
  }

  try {
    const { brief, durationMs, usage } = await summarizeWithLlm(
      validated.data.transcript,
      {
        provider,
        model,
        apiKey,
        baseUrl: env.LLM_BASE_URL,
        thinkingLevel,
      },
      fetchImpl,
    );

    console.log(
      JSON.stringify({
        event: "summarize_ok",
        requestId,
        provider,
        model,
        thinkingLevel,
        durationMs,
        inputChars: validated.data.transcript.length,
        taskCount: brief.tasks.length,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        thoughtTokens: usage?.thoughtTokens,
      }),
    );

    return jsonResponse(
      {
        ok: true,
        data: brief,
        meta: { provider, model, durationMs },
      },
      200,
      requestId,
    );
  } catch (err) {
    if (err instanceof LlmError) {
      console.error(
        JSON.stringify({
          event: "summarize_llm_error",
          requestId,
          provider,
          model,
          thinkingLevel,
          code: err.code,
          status: err.status,
          upstreamStatus: err.upstreamStatus,
          retryable: err.retryable,
        }),
      );
      return errorResponse(err.code, err.message, err.status, err.retryable, requestId);
    }

    console.error(
      JSON.stringify({
        event: "summarize_unexpected_error",
        requestId,
        provider,
        model,
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return errorResponse(
      "INTERNAL_ERROR",
      "Внутренняя ошибка сервера. Попробуйте повторить запрос — ваш текст сохранён.",
      500,
      true,
      requestId,
    );
  }
}

export async function handleApiRequest(
  request: Request,
  env: WorkerEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const requestId = crypto.randomUUID();

  if (url.pathname === "/api/health") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return errorResponse("NOT_FOUND", "Метод не поддерживается.", 405, false, requestId, {
        allow: "GET, HEAD",
      });
    }

    const provider = normalizeProvider(env.LLM_PROVIDER);
    const model = resolveModel(provider, env.LLM_MODEL);
    const body = {
      ok: true,
      configured: Boolean(env.LLM_API_KEY?.trim()),
      provider,
      model,
      ...(provider === "gemini"
        ? { thinkingLevel: normalizeThinkingLevel(env.LLM_THINKING_LEVEL) }
        : {}),
    };
    if (request.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          ...API_SECURITY_HEADERS,
          "content-type": "application/json; charset=utf-8",
          "x-request-id": requestId,
        },
      });
    }
    return jsonResponse(body, 200, requestId);
  }

  if (url.pathname === "/api/summarize") {
    return handleSummarize(request, url, env, requestId, fetchImpl);
  }

  return errorResponse("NOT_FOUND", "Маршрут API не найден.", 404, false, requestId);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApiRequest(request, env);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
