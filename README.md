# Dellivery NDR Rescue

Multilingual COD delivery rescue platform built as a modular monolith with Next.js (App Router), TypeScript, PostgreSQL 16, Prisma, Tailwind CSS, Zod, Recharts, Vitest, and Playwright.

## Live Deployment & Links
- **Production App:** https://dellivery-ndr-rescue-rho.vercel.app
- **Customer Rescue Chat (`/chat`):** https://dellivery-ndr-rescue-rho.vercel.app/chat *(synthetic demo session—no login required)*
- **Ops Desk Console (`/ops`):** https://dellivery-ndr-rescue-rho.vercel.app/ops *(protected by `OPS_API_KEY` via `HttpOnly` signed session cookie)*
- **Health Check:** https://dellivery-ndr-rescue-rho.vercel.app/api/health
- **Architecture:** [`ARCHITECTURE.md`](ARCHITECTURE.md) | **Discovery (≤2 pages):** [`docs/discovery.md`](docs/discovery.md) | **Rubric Audit:** [`docs/scorecard-100.md`](docs/scorecard-100.md)

## Feature Status
| Area | Status | Notes |
|---|---|---|
| Discovery & scoping (`M1`) | Done | `docs/discovery.md` grounded in 2,000 NDRs + 300 convs |
| TMS integration (`M2`) | Live-verified | Bearer auth, shared 30 rpm limiter, pagination, backoff + jitter, `Retry-After`, persistent `Idempotency-Key`, lost-response recovery |
| Conversation agent (`M3`) | Live-verified | All 5 NDR reasons, EN / HI / Hinglish / Tamil + native scripts, single-call `extractTurn` + `PlaybookRetriever` + field-level merging + mid-confirmation edits |
| Write-back & timeline (`M4`) | Live-verified | All 5/5 real TMS write-backs verified (`REATTEMPT_SCHEDULED` with no duplicates, `ADDRESS_UPDATE`, `PREPAID_PENDING`, `RTO_CONFIRMED`, `opted_out: true`) |
| Ops console (`M5`) | Live-verified | KPIs, AWB/brand/reason/language/state filters + pagination, masked transcript, copyable `Idempotency-Key`, transactional Take Over / Release to AI |
| Safety (`M6`) | Live-verified | Fail-closed PII masking before LLM & logs, `OPT_OUT` prioritized over abuse (`100%/100%` holdout P/R), post-LLM promise/fake-success guardrails, AES-256-GCM credentials |
| Webhooks (`POST /api/webhooks/tms`) | Deferred (`501`) | TMS signature scheme is undocumented; polling is used |
| Background worker | Implemented | `npm run worker:start` (separate process) + `CRON_SECRET`-protected `POST /api/cron/worker` tick endpoint |
| Outbound voice call (Bonus) | Out of scope (V1) | Requires paid telephony provider; documented in `docs/discovery.md` |

## Test Logins & Access
- **Customer Chat (`/chat`):** Open directly in incognito—creates an isolated synthetic session with an `HttpOnly` signed cookie. No real couriers are dispatched.
- **Ops Desk (`/ops`):** Enter your configured `OPS_API_KEY` (server-side env var; never committed or exposed in client bundles).
- **Automated Eval Hooks (`ENABLE_EVAL_ENDPOINTS=true`):**
  - `POST /api/eval/conversations` — `{"awb":"...","tms_api_key":"..."}` → `{"conversation_id":"...","messages":[{"text":"..."}]}`
  - `POST /api/eval/conversations/{id}/messages` — `{"text":"..."}` → `{"messages":[{"text":"..."}]}`

## Setup
1. Copy `.env.example` to `.env` and configure:
   - Required: `DATABASE_URL`, `CREDENTIAL_ENCRYPTION_KEY`, `PII_HASH_PEPPER`, `OPS_API_KEY`.
   - Optional: `TMS_API_KEY` (background poller), `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (defaults to deterministic `NullLlmProvider` if unset), `CRON_SECRET` (for `POST /api/cron/worker`), `ENABLE_EVAL_ENDPOINTS`, `PILOT_DATA_DIR` (eval-only).
2. Install dependencies: `npm install`.
3. Generate Prisma client & apply migrations: `npm run db:generate && npm run db:deploy`.
4. Run web app: `npm run dev` (or `npm run build && npm run start`).
5. Run worker separately: `npm run worker:start`.

## Verification Commands
- `npm run typecheck && npm run lint && npm test` — Full CI check (excludes `day3-300-replay`, which requires `PILOT_DATA_DIR`).
- `npm run test:eval:300` — Fail-loud 300-conversation replay harness reporting accuracy, safety counters, `totalCostInr`, and `costPerRescuedInr` (`₹/rescued shipment`).
- `npx playwright test` — Browser E2E suite (`tests/e2e/ops-desk.spec.ts`).

## Dataset Hygiene
Raw pilot files stay **outside** the repository and are referenced solely via `PILOT_DATA_DIR`. Secrets, `.env`, `.neon`, and raw `.jsonl`/`.csv` files are excluded via `.gitignore`.

## AI Usage Log
- **Build-time AI coding assistant:** Antigravity (used for scaffolding, refactoring, multi-agent code audit, test generation, and debugging edge cases). Every architectural decision, security check, live sandbox test, and production deployment was reviewed and verified end-to-end.
- **Runtime LLM:** Groq OpenAI-compatible API (`openai/gpt-oss-20b` with `reasoning_effort: "low"`), called strictly after fail-closed PII redaction for untrusted structured entity extraction (`extractTurn`) and guardrailed WhatsApp reply phrasing (`composeReply`). Deterministic TypeScript code owns all state transitions, validation gates, `STOP` opt-outs, and TMS write authorizations.
