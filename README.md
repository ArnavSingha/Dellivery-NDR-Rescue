# Dellivery NDR Rescue

Multilingual COD delivery rescue platform built as a modular monolith with Next.js (App Router), TypeScript, PostgreSQL, Prisma, Tailwind CSS, Zod, Vitest, and Playwright.

## Status
- **Local Engineering:** Core web app, customer demo chat (`/chat`), Ops Desk (`/ops`), standalone background worker (`npm run worker:start`), TMS adapter/rate-limiter/reconciler, evaluation endpoints, and `Dockerfile` are implemented.
- **Repository:** GitHub remote configured at `https://github.com/ArnavSingha/Dellivery-NDR-Rescue.git`.
- **Cloud Deployment:** Pending (no live cloud URL yet). See `docs/deployment.md` and `docs/scorecard-100.md`.

## Key Routes
- `/chat` — Mobile-first multilingual WhatsApp-style customer demo chat backed by `ConversationOrchestrator` and an HttpOnly signed session cookie.
- `/ops` — Ops Desk (Overview KPIs, Inbox, Conversation Inspector, timeline, Take Over / Release to AI), gated by `OPS_API_KEY`.
- `/api/health` — Liveness probe returning `{"status":"ok"}`.

## Setup
1. Copy `.env.example` to `.env` and configure:
   - Required: `DATABASE_URL`, `CREDENTIAL_ENCRYPTION_KEY`, `PII_HASH_PEPPER`, `OPS_API_KEY`.
   - Optional: `TMS_API_KEY` (background `POLL_NDR_FEED` worker), `LLM_API_KEY` (OpenAI-compatible provider; leave empty for deterministic `NullLlmProvider` fallback), `ENABLE_EVAL_ENDPOINTS`, `PILOT_DATA_DIR` (eval-only).
2. Start PostgreSQL (local PostgreSQL 16 service or `docker compose up -d`).
3. Install dependencies: `npm install`.
4. Generate Prisma client & apply migrations: `npm run db:generate && npm run db:deploy`.
5. Run the web server: `npm run dev` (or `npm run build && npm run start`).
6. Run the background worker in a separate process: `npm run worker:start`.

## Verification & Evaluation Commands
- `npm run typecheck && npm run lint && npm test` — Runs the unit/integration suite excluding `tests/day3-300-replay.integration.test.ts` so clean clones/CI pass without the private dataset.
- `npm run test:eval:300` — Fail-loud 300-conversation replay harness requiring `PILOT_DATA_DIR/sample_conversations.jsonl`. Aggregates accuracy, per-language/per-reason breakdowns, safety counters, `totalCostInr`, and `costPerRescuedInr` (`₹/rescued shipment`).
- `npx playwright test` — Browser E2E suite (`tests/e2e/ops-desk.spec.ts`).

## Docker
The multi-stage `Dockerfile` supports both services:
- **Web server (default):** `npm run start` (exposes `:3000`, uses the built-in `HEALTHCHECK` against `http://127.0.0.1:3000/api/health`).
- **Background worker:** override the command to `npm run worker:start` and disable/override the `:3000/api/health` `HEALTHCHECK` (e.g., `--no-healthcheck` or platform healthcheck disabled), since the worker does not listen on `:3000`.

## Dataset Hygiene
Keep raw pilot files outside this workspace and reference them only through `PILOT_DATA_DIR`. Raw `.jsonl` files and secrets are excluded via `.gitignore`.

## Evaluation Endpoints (Gated by `ENABLE_EVAL_ENDPOINTS`)
- `POST /api/eval/conversations` — `{"awb":"...","tms_api_key":"..."}` → `{"conversation_id":"...","messages":[{"text":"..."}]}`
- `POST /api/eval/conversations/{id}/messages` — `{"text":"..."}` → `{"messages":[{"text":"..."}]}`
