# MeetingBrief

Веб-приложение, которое превращает текстовую расшифровку встречи в **краткое резюме** и **список задач** без выдуманных сроков и ответственных.

Собрано под тестовое задание **Robots Guild** на **React 19 + TypeScript + Tailwind CSS v4 + Cloudflare Workers (Static Assets)** с поддержкой **Google Gemini Interactions API (`gemini-helium`)**, а также DeepSeek, OpenAI и Anthropic.

- **Демо:** https://meeting-brief.iqumnov.com
- **Репозиторий:** https://github.com/Iqumnov/RobotsGuild

## Возможности

- **Чистый русскоязычный интерфейс:** тестовое задание, пример с «пятницей» и клиентский сценарий на русском; при этом модель автоматически отвечает на языке входного текста (если вставить английскую расшифровку — резюме и задачи будут на английском).
- **Валидация на клиенте до запроса:** пустое поле или текст только из пробелов показывают понятную подсказку прямо в форме — сетевой запрос не уходит. Превышение лимита `25 000` символов подсвечивается живым счётчиком.
- **Фронтирный LLM на сервере:** ключ `LLM_API_KEY` хранится только в секрете Cloudflare Worker (никогда не попадает в бандл или репозиторий). Для Gemini передаётся `store: false`, чтобы расшифровки встреч не сохранялись на стороне провайдера.
- **Точная защита от выдуманных сроков и ответственных:** строгая JSON-схема (`MEETING_BRIEF_JSON_SCHEMA`), системный промпт без переобучения на конкретный пример и `zod`-нормализация разделяют *общую дату события/релиза* и *личные дедлайны задач*. Если срок или исполнитель не указаны — возвращается `null`.
- **Явное состояние «задач нет»:** при отсутствии поручений интерфейс прямо сообщает об этом.
- **Устойчивые ошибки и отмена гонок:** один автоматический ретрай при транзиентном `503/500/502/504`, понятные сообщения при `429`/таймауте/некорректном JSON, **сохранение введённого текста** и кнопка **«Повторить»**, а также отмена устаревшего запроса при очистке или переключении примера (`AbortController`).
- **Продуктовые детали:** 3 демо-примера под кнопкой «Разобрать», шорткат `⌘/Ctrl + Enter`, пошаговый индикатор загрузки, копирование в **Markdown** (с fallback для старых браузеров), прокрутка длинных расшифровок.

## Стек и архитектура

- **Frontend:** React 19, TypeScript (strict), Vite 6, Tailwind CSS v4, Lucide Icons, `Poppins` + `Onest` + `JetBrains Mono`
- **Backend / Edge:** Cloudflare Workers + Static Assets (`wrangler.jsonc`, `workers_dev: false`, `preview_urls: false`)
- **LLM-адаптер:** `worker/llm.ts` на чистом `fetch` (без тяжёлых SDK):
  - **Gemini Interactions API** (`/v1beta/interactions`, `gemini-helium`, `thinking_level: "low"`, `response_format` JSON Schema, `store: false`)
  - DeepSeek / OpenAI (`/chat/completions`)
  - Anthropic (`/messages`)
- **Валидация:** `zod` (единые схемы `shared/schema.ts` для клиента и Worker)
- **Тесты:** Vitest (`tests/meeting-brief.test.ts`)

## Безопасность и оптимизация

- **Защита от prompt injection и раздувания ответа:** текст встречи оборачивается в `<transcript>...</transcript>` с экранированием закрывающих тегов и явным правилом считать содержимое недоверенными данными. Схема `zod` ограничивает размеры `summary`, `title`, `owner`, `deadline` и число задач (`<= 50`), а ответ провайдера читается потоково с лимитом `256 KB`.
- **Защита от злоупотреблений:** проверка `Origin` и `Sec-Fetch-Site` на `POST /api/summarize` (`403` для чужих сайтов), строгий `Content-Type: application/json` (`415`), Cloudflare Workers **Rate Limiting binding** (`RATE_LIMITER`, `12 req / 60s` на IP с нормализацией IPv6 по `/64`), отмена upstream-запроса при отключении клиента (`request.signal`), учёт `Retry-After` при `503`.
- **Потоковое ограничение тела запроса:** `readUtf8WithLimit` ([worker/http.ts](worker/http.ts)) считает реальные UTF-8 байты чанками и сразу отменяет стрим (`413` на входе / `502` на выходе), даже если `Content-Length` отсутствует или занижен.
- **Надёжность UI и приватность:** React `ErrorBoundary`, `noindex, nofollow` + `public/robots.txt`, **lazy-loaded Three.js PBR WebGL2 3D-кнопка-«печатка» без рамки** ([StampButton3D.ts](src/components/StampButton3D.ts): кастомное dark-studio softbox HDR окружение, вогнутый эргономичный паз для пальца с `clearcoat` и зональным `roughness`/`bump`, микро-шов литья 360°, LED-индикатор на передней фаске, точный цвет Robots Guild `#0f8a44` / `#0a6e35`, цветная каустическая тень, выгравированная на `CanvasTexture` легенда и spring-damper физика; CSS fallback для instant first paint / `prefers-reduced-motion` / no-WebGL), GitHub Actions CI (`.github/workflows/ci.yml`).
- **Таймауты на всём жизненном цикле ответа:** `AbortController` работает и во время получения заголовков, и во время чтения ответа (`45 s` на сервере, `55 s` на клиенте — с запасом под длинные многоминутные расшифровки).
- **Заголовки безопасности:** CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `COOP`/`CORP` — настроены и в `public/_headers` (для статики), и на всех `/api/*` ответах.
- **Приватность логов:** включены Workers Logs и Traces (`observability.enabled = true`, `redact_query_string = true`, `traces.enabled = true`). В структурированные JSON-логи пишутся только технические метаданные (`requestId`, `provider`, `model`, `durationMs`, `inputChars`, `taskCount`, токены) — **текст расшифровки, IP и ключи не логируются**.
- **Кэширование:** `/assets/*` кэшируется с `immutable` на год, HTML — `max-age=0, must-revalidate`.

## Почему `gemini-helium`, а не `gemini-4-hydrogen`

Проверил обе модели живыми запросами к `/v1beta/interactions` (на одном и том же ключе):

- **`gemini-4-hydrogen`:** `5/5` ответов вернули `HTTP 503 high demand` на Free Tier.
- **`gemini-helium` (`thinking_level: "low"`):** стабильно проходит тестовые, невидимые и длинные диалоговые сценарии (`no-tasks` 1 419 симв. → `tasks: []`, `product-sync` 2 251 симв. → 5 задач с точным разделением сроков/владельцев и без отклонённых идей/даты релиза в дедлайнах). На коротких текстах `1.6–5.6 с`, в пиковую нагрузку на длинных диалогах до `26–34 с` (поэтому таймауты подняты до `45 s` / `55 s`).
- **Рекомендация для продакшена:** на Free Tier лимит Google составляет `5 RPM` и `20 RPD` (запросов в день) на `gemini-helium`; для демо/ревью лучше привязать биллинг в AI Studio (включая бонусные кредиты Google AI Pro).

## Локальный запуск

Требования: Node.js `>= 22.19`, `pnpm`.

```bash
pnpm install
cp .dev.vars.example .dev.vars
# Задайте LLM_API_KEY (при необходимости LLM_PROVIDER, LLM_MODEL, LLM_THINKING_LEVEL)

pnpm dev:worker   # Собирает фронтенд и запускает Worker + UI на http://127.0.0.1:8787
```

Для разработки с HMR (во втором терминале при запущенном `dev:worker`):

```bash
pnpm dev          # Vite на http://localhost:5173 с прокси /api -> 127.0.0.1:8787
```

## Переменные окружения

| Переменная | Где задаётся | Обязательна | По умолчанию | Описание |
| --- | --- | --- | --- | --- |
| `LLM_PROVIDER` | `wrangler.jsonc` / `.dev.vars` | Нет | `gemini` | `gemini`, `deepseek`, `openai` или `anthropic` |
| `LLM_MODEL` | `wrangler.jsonc` / `.dev.vars` | Нет | `gemini-helium` | Имя модели выбранного провайдера |
| `LLM_THINKING_LEVEL` | `wrangler.jsonc` / `.dev.vars` | Нет | `low` | `minimal`, `low`, `medium`, `high` (для Gemini) |
| `LLM_API_KEY` | `.dev.vars` / `wrangler secret put` | **Да** | — | API-ключ провайдера (объявлен в `secrets.required`) |
| `LLM_BASE_URL` | `.dev.vars` / `wrangler secret put` | Нет | Официальный URL | Кастомный HTTPS-эндпоинт (или loopback для прокси) |

## Проверки и деплой

```bash
pnpm cf-typegen   # Генерация worker-configuration.d.ts из wrangler.jsonc
pnpm check        # TypeScript (strict) + Vitest + production build
npx wrangler deploy --dry-run

# Публикация (после `npx wrangler login`):
grep '^LLM_API_KEY=' .dev.vars | cut -d= -f2- | npx wrangler secret put LLM_API_KEY
pnpm deploy
```

## Ограничения текущей версии

- Cloudflare Rate Limiting binding считает запросы приблизительно на уровне одного POP (не строгий глобальный счётчик).
- История встреч не сохраняется между перезагрузками страницы.
- Максимальный размер одной расшифровки — `25 000` символов (~30–40 минут разговора).

## Что улучшил бы дальше

- Строгий глобальный rate limit / квоты через Durable Object.
- Загрузка `.txt`, `.vtt`, `.srt` и чанкирование многочасовых встреч.
- Редактирование и экспорт задач в Linear / Notion / Telegram одним кликом.
- Автоматический eval-набор в CI на 20–30 реальных и граничных расшифровках.
