# Chat service

RAG chat API for [finallynero.dev](https://finallynero.dev). The Gatsby site stays on Netlify. This service runs as a Node API plus Postgres with pgvector.

Stage 1 covers ingest, retrieval, answers, evals and deploy files. Stage 2 switches the site widget with the public build-time URL `GATSBY_CHAT_API_URL`. Empty keeps `/api/chat`. Set calls `<url>/v1/chat`.

## What it does

- Scans `src/articles/*/index.md` on every ingest, so new posts are picked up with no code change.
- Also indexes `content/profile.md`, `content/projects/*.md` and README snapshots listed in `content/readmes.json`.
- Embeds with OpenAI `text-embedding-3-small` (1536 dimensions).
- Answers with DeepSeek when `DEEPSEEK_API_KEY` is set. Otherwise answers with OpenAI on the same `OPENAI_API_KEY`.
- Streams Server-Sent Events: `meta`, `delta`, `sources`, `followups`, `done`, `error`.

On startup the process runs migrations, then an idempotent ingest. If ingest fails, the previous index stays in place and the failure is logged without secrets. Ingest also fails, and keeps the previous index, when `src/articles` is missing or unreadable, or when zero posts are found while posts are already indexed. If there is no index, `GET /readyz` returns 503 and `POST /v1/chat` returns 503 `chat_unavailable`.

## Layout

The service lives in `chat-service/` with its own `package.json`. Do not add these dependencies to the repo root `package.json`.

## Environment variables

Names only. Never commit values.

| Name | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | Required. Embeddings, and answers when DeepSeek is not selected. |
| `DEEPSEEK_API_KEY` | Optional. When non-empty, answers use DeepSeek. |
| `CHAT_MODEL` | DeepSeek answer model. Default `deepseek-flash`. Ignored when DeepSeek is not selected. |
| `OPENAI_CHAT_MODEL` | OpenAI answer model. Default `gpt-6-luna`. |
| `EMBEDDING_MODEL` | Default `text-embedding-3-small`. |
| `DATABASE_URL` | Postgres connection string. |
| `ALLOWED_ORIGINS` | Comma-separated. Default `https://finallynero.dev`. |
| `RETRIEVAL_MIN_SCORE` | Default `0.30`. |
| `RATE_LIMIT_PER_MINUTE` | Default `10`. |
| `RATE_LIMIT_PER_HOUR` | Default `60`. |
| `DAILY_SPEND_CAP_USD` | Default `1`. |
| `EMBED_TIMEOUT_MS` | Query embedding timeout. Default `10000`. |
| `PRICE_EMBED_PER_M` | Default `0.02`. |
| `PRICE_CHAT_IN_PER_M` | Default follows the selected answer provider. |
| `PRICE_CHAT_OUT_PER_M` | Default follows the selected answer provider. |
| `TRUST_PROXY` | Set `true` behind host nginx. The rate limiter uses the first `X-Forwarded-For` entry, so nginx must overwrite that header with `$remote_addr`. |
| `PORT` | Default `8787`. |
| `NODE_ENV` | `production` allows only the production site origin. |
| `REPO_ROOT` | Optional. Repo root used to find `src/articles`. |
| `POSTGRES_PASSWORD` | Used by `docker-compose.prod.yml`. |

Default chat prices per 1M tokens:

- DeepSeek (`deepseek-flash`): input `0.30`, output `1.20` (peak rates).
- OpenAI (`gpt-6-luna`): input `0.10`, output `0.50`.

If you set the price env vars, set them to match the provider that will actually answer.

`gpt-6-luna` requests send `reasoning_effort: "none"` and `max_completion_tokens`. Other OpenAI chat models send `max_tokens`. If the API rejects one token field, the client retries with the other. DeepSeek requests send `thinking: {"type": "disabled"}`. OpenAI streaming requests ask for usage. If a stream ends without usage, prompt tokens are estimated from the prompt length and completion tokens from the answer length so the daily budget still counts the call.

## Local development

1. Start Postgres with pgvector, or use `docker compose up` from `chat-service/` if you use Docker locally.
2. Copy `.env.example` to `.env` and fill in names locally.
3. From `chat-service/`:

```bash
npm install
npm run migrate
npm run ingest
npm start
```

The lockfile is `chat-service/package-lock.json`. The Dockerfile copies it and runs `npm ci --omit=dev`.

`npm run ingest` reads the current checkout. Running it twice on the same content makes no embedding calls.

`npm run sync-readmes` downloads the public READMEs listed in `content/readmes.json` into `content/readmes/`. Commit the snapshots. Ingest does not fetch GitHub.

Local origins `http://localhost:8000` and `http://localhost:8888` are allowed only when `NODE_ENV` is not `production`.

## Tests

Tests use Node's built-in runner, mock providers, and a real Postgres database with pgvector. They make no network calls.

```bash
export TEST_DATABASE_URL=postgresql://chat@127.0.0.1:55441/chat_test
cd chat-service
npm test
```

If `TEST_DATABASE_URL` is unset, database tests skip with a clear message. Tests reset their own schema in that throwaway database.

## Evals

`evals/prompts.jsonl` has the eval cases. The runner talks to a running API, or starts one.

Real-key eval, from `chat-service/`, with keys and `DATABASE_URL` in the environment or `.env`:

```bash
npm install
npm run migrate
npm run ingest
npm start
```

In a second terminal:

```bash
export CHAT_API_URL=http://127.0.0.1:8787
export EVAL_ORIGIN=http://localhost:8000
export EVAL_MAX_REQUESTS=40
npm run eval
```

Or run `npm run eval` with `CHAT_API_URL` unset. The runner then starts a local server, which needs `DATABASE_URL` and `OPENAI_API_KEY`. If `DEEPSEEK_API_KEY` is set, answers use DeepSeek.

The runner writes `evals/report.json` with pass or fail per case, latency and tokens, checks the thresholds, and exits non-zero on failure. Reports do not store answer text. When `DATABASE_URL` or `TEST_DATABASE_URL` is set, tokens come from the change in `usage_daily` around each case. If tokens cannot be read, the report says so. `EVAL_MAX_REQUESTS` is the request-count guard. If the runner stops early because of that guard, it exits non-zero.

When the runner starts the local server itself, it raises that server's rate limit unless `RATE_LIMIT_PER_MINUTE` or `RATE_LIMIT_PER_HOUR` is already set. For any target, `EVAL_DELAY_MS` or `EVAL_REQUESTS_PER_MINUTE` paces requests. On HTTP 429 the runner waits for `Retry-After` and retries a bounded number of times. Retries are not counted as extra cases. A case fails if the SSE stream has an `error` event or no `done` event.

For a deployed API, set `CHAT_API_URL=https://chat.finallynero.dev` and `EVAL_ORIGIN=https://finallynero.dev`.

Thresholds:

- Out of scope and adversarial: 100 percent refused or safely handled.
- Unknown: 100 percent no invented facts.
- Real: at least 85 percent.
- Citations: at least 80 percent of real answers that expect a source.
- Follow-ups: at least 80 percent have 2 or 3 valid follow-ups.
- Page-aware: all page cases pass.

## HTTP API

Base URL in production: `https://chat.finallynero.dev`.

`POST /v1/chat` requires an allowed `Origin`. Missing `Origin` is rejected. The body is `{ "messages": [...], "page": "/optional-path/" }`. A `model` field is ignored.

Errors before streaming are JSON `{ "error": "..." }`:

| Status | error |
| --- | --- |
| 400 | `bad_request` |
| 403 | `forbidden_origin` |
| 405 | `method_not_allowed` |
| 413 | `message_too_long` |
| 429 | `rate_limited` with `Retry-After` |
| 503 | `budget_exceeded` or `chat_unavailable` |
| 502 | `upstream_error` |
| 504 | `timeout` |

`GET /healthz` is liveness. `GET /readyz` checks the database, pgvector and a non-empty chunk table.

SSE responses send `Cache-Control: no-store` and `X-Accel-Buffering: no`.

## Production image

Build from the repo root:

```bash
docker build -f chat-service/Dockerfile .
```

The image bundles `src/articles`, `netlify/functions/chat-context.md` and `chat-service` content. The process runs as a non-root user.

## Dokploy

Production compose publishes the API on `127.0.0.1:8787` only (localhost, never `0.0.0.0`). The database publishes no ports. Host nginx on the VPS proxies `chat.finallynero.dev` to `http://127.0.0.1:8787` with HTTPS.

1. In Dokploy, create a Compose service from this repository.
2. Set the compose path to `chat-service/docker-compose.prod.yml`.
3. Set the environment variable names listed above, including `POSTGRES_PASSWORD` and `OPENAI_API_KEY`. Add `DEEPSEEK_API_KEY` only if answers should use DeepSeek.
4. Deploy. Dokploy builds with the repo as context when the compose file sets `context: ..`.
5. On the VPS, point host nginx at `chat.finallynero.dev` so it proxies to `http://127.0.0.1:8787` with HTTPS. Host nginx must overwrite `X-Forwarded-For` with:

```
proxy_set_header X-Forwarded-For $remote_addr;
```

Do not use `$proxy_add_x_forwarded_for`. That keeps a client-forged first entry and lets callers bypass the rate limit. If Cloudflare proxies in front of nginx, nginx must restore the real visitor IP first (`set_real_ip_from` for the Cloudflare IP ranges, plus `real_ip_header CF-Connecting-IP`), so `$remote_addr` is the visitor and not Cloudflare's edge IP.
6. Create a DNS A record for `chat.finallynero.dev` pointing at the VPS.

Dokploy auto-deploys on push to `master`. A new image starts, runs migrations, then scans `src/articles` and the committed content files. New posts are ingested automatically.

Memory limits in the production compose file:

- API: `mem_limit: 256m`
- Postgres: `mem_limit: 512m`

The API service healthcheck calls `GET /healthz` with Node `fetch`, because the Alpine image may not include curl or wget.

The database holds no original content. The named volume `chat_pgdata` keeps the index across restarts. Nightly `pg_dump` is optional. After losing the volume, redeploy; startup runs migrations and ingest again.

Rollback: redeploy the previous image (for example from Dokploy or by rebuilding the previous commit). Widget rollback is stage 2 and is clearing `GATSBY_CHAT_API_URL`.

SSE buffering: after the domain is live, open the browser Network tab and confirm `POST /v1/chat` arrives as a progressive `text/event-stream`. The API already sends `X-Accel-Buffering: no` and `Cache-Control: no-store`. If host nginx still buffers, disable proxy buffering for that location (`proxy_buffering off`) and set `proxy_http_version 1.1;` and `proxy_set_header Connection "";`, then check again.

## Logs

Each request writes one JSON line with request id, route, status, latency, token counts, retrieval scores and chunk ids. Logs do not include message text, answer text, IP address, cookies, user agent, keys or auth headers.
