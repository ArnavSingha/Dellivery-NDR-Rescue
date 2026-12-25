# Dellivery NDR Rescue — Final Submission Checklist

## Core Application
- [x] Next.js (App Router) + TypeScript strict mode (`tsc --noEmit` passing)
- [x] PostgreSQL 16 + Prisma schema (14 domain models + `TmsRateLimitBucket`)
- [x] Additive migrations applied & verified (`prisma migrate status`: up to date)
- [x] Partial unique index preventing duplicate active conversations per NDR
- [x] Shared PostgreSQL-backed API-key rate limiter (30 rpm max / 25 rpm sustained)
- [x] Dedicated TMS adapter (`Bearer`, pagination, `Retry-After`, backoff + jitter, `Idempotency-Key`)
- [x] Shared idempotent `TmsOperationExecutor` with UTC-safe `SKIP LOCKED` leases
- [x] Separate executable Node.js worker (`src/worker/index.ts`) with graceful shutdown
- [x] Live-verified TMS reconciler (including `PREPAID_PENDING`, `REATTEMPT_SCHEDULED`, `RTO_CONFIRMED`, `opted_out`)
- [x] Exact evaluation contracts preserved (`/api/eval/conversations` & `/api/eval/conversations/{id}/messages`)
- [x] Webhook ingress safely deferred (`501`) until TMS documents signing scheme
- [x] Responsive Ops Desk UI (Overview, Inbox, Conversation Inspector, Timeline, Takeover/Release)

## Security & Hygiene
- [x] AES-256-GCM encryption for TMS credentials & customer PII
- [x] Fail-closed PII redaction before any LLM call
- [x] Redacted structured logging (zero raw `console.*` in `src/`)
- [x] Signed HttpOnly Ops session cookie + security headers
- [x] Zero raw pilot datasets, `.env`, or temp scripts in repo
- [x] Clean `.gitignore` excluding `.env`, `*.jsonl`, `pilot-pack/`, `playwright-report/`, `test-results/`

## Verification & Documentation
- [x] Complete Vitest suite: **52/52 passed** across 8 test files (including **300/300** live replay)
- [x] Live TMS sandbox smoke test across all 5 write endpoints + idempotency replay
- [x] Playwright browser E2E suite installed & configured (`tests/e2e/ops-desk.spec.ts`)
- [x] Docs complete: `architecture.md`, `database-design.md`, `conversation-state-machine.md`, `tms-reliability.md`, `security-design.md`, `security-audit.md`, `demo-script.md`, `deployment.md`, `final-evaluation.md`
- [x] Dedicated fail-loud evaluation command added: `npm run test:eval:300` (fails explicitly if `PILOT_DATA_DIR/sample_conversations.jsonl` is unavailable or <300 rows)
- [x] Local Git commit created on `main` (no remote push performed)

## User Actions Required for Public Launch
- [ ] Create public GitHub repository, add remote (`git remote add origin <url>`), and push `main`.
- [ ] Provision managed PostgreSQL + host Next.js app + separate persistent Node.js worker (do **not** run the worker inside a serverless function).
- [ ] Set platform-managed secrets (`DATABASE_URL`, `CREDENTIAL_ENCRYPTION_KEY`, `PII_HASH_PEPPER`, `OPS_API_KEY`, `TMS_BASE_URL`, `ENABLE_EVAL_ENDPOINTS=true`).
- [ ] Run `npx prisma migrate deploy` and probe public `/api/health` and `/api/eval/*`.
