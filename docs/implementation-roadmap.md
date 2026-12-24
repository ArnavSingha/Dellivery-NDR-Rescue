# Dellivery NDR Rescue — 5-Day Implementation Roadmap

Aligned with Ritu's Friday demo milestone and zero compromises on idempotency, PII safety, or eval contracts.

```mermaid
flowchart LR
    D1["Day 1\nFoundation, DB &\nTMS Adapter"] --> D2["Day 2\nSecurity, Policy &\nState Machine"]
    D2 --> D3["Day 3\nEval Endpoints &\n300-Conv Harness"]
    D3 --> D4["Day 4\nWorker, Ops Desk &\nHuman Takeover"]
    D4 --> D5["Day 5\nKPIs, E2E Tests &\nFriday Demo Prep"]
```

---

## Day 1 — Project Scaffold, Database Schema & TMS Adapter
**Goal:** Working Next.js + PostgreSQL + Prisma foundation and battle-tested TMS adapter verified against a live sandbox tenant key.

- [ ] **D1.1** Scaffold Next.js (App Router, TypeScript), Tailwind CSS, shadcn/ui, Zod, Vitest, Playwright, and `.gitignore` (block `pilot-pack/` and `*.jsonl`).
- [ ] **D1.2** Implement `src/lib/env.ts` (Zod-validated `DATABASE_URL`, `PILOT_DATA_DIR`, `TMS_BASE_URL`, `CREDENTIAL_ENCRYPTION_KEY`, `PII_HASH_PEPPER`, `ENABLE_EVAL_ENDPOINTS`).
- [ ] **D1.3** Apply Prisma schema (`Brand`, `BrandConfiguration`, `Shipment`, `NdrEvent`, `Conversation`, `ConversationState`, `Message`, `RescueOutcome`, `TmsOperation`, `ShipmentTimelineEvent`, `CustomerConsent`, `OptOut`, `HumanHandoff`, `ScheduledJob`) + raw SQL partial unique index & check constraints.
- [ ] **D1.4** Provision one sandbox tenant key (`POST /v1/sandbox/tenants`) and capture **redacted** response shapes for `/v1/ndr`, `/v1/shipments/{awb}`, `/v1/pincodes/{pin}`, and one test write to finalize Zod schemas (no guessing).
- [ ] **D1.5** Build `src/modules/tms/`: Bearer auth, shared Postgres-coordinated 30 rpm rate limiter (capped 25 rpm), pagination (`per_page=50`), exponential backoff + jitter, `Retry-After`, deterministic `Idempotency-Key`, and `GET /v1/shipments/{awb}` reconciler.
- **Exit Gate:** Vitest passes for limiter, backoff, `Retry-After`, idempotency key stability, pagination cursor, and duplicate-active-conversation DB constraint.

---

## Day 2 — Security Vault, Deterministic Policies & State Machine
**Goal:** Complete PII-safe, multilingual, deterministic rescue brain with zero LLM leakage.

- [ ] **D2.1** Build `src/modules/security/`: AES-256-GCM encryption/decryption envelope, HMAC `phoneHash`, pre-LLM PII redactor (fail-closed canary test), and redacted structured logger.
- [ ] **D2.2** Build `src/lib/time.ts`: `Asia/Kolkata` current-date window validator (`today..+3`, **no Sundays**, `morning|afternoon|evening`).
- [ ] **D2.3** Build `src/modules/policy/`:
  - Explicit `STOP` vs. abuse (`close_politely`) classifier (verified against `"stop wasting my time"` trap).
  - No-promise guard (blocks refunds, discounts, free delivery).
  - Local 6-digit pincode validator & slot/address completeness checks.
  - Explicit multilingual confirmation parser (`en`, `hi`, `hinglish`, `ta`).
- [ ] **D2.4** Build `src/modules/language/`: Unicode script + Hinglish lexicon detector, dynamic turn language switching (never city-based), cost-efficient multilingual response templates, and PII-masked LLM extractor fallback for messy turns.
- [ ] **D2.5** Build `src/modules/conversation/`: Full 11-state machine with all 5 NDR reason workflows, `CustomerConsent` gating, `humanTakeoverActive` lockout, `OPTED_OUT` hard stop, and `TmsOperation` authorize-before-write outbox transactions.
- **Exit Gate:** Unit tests cover all 11 states, 5 reason codes, Sunday rejection, 5-digit pincode rejection, STOP vs abuse, no-promise, ambiguous reply rejection, and PII redaction canary tests.

---

## Day 3 — Exact Evaluation Endpoints & 300-Conversation Eval Harness
**Goal:** Both automated evaluation endpoints live and verified; offline harness running all 300 conversations from `PILOT_DATA_DIR`.

- [ ] **D3.1** Implement `POST /api/eval/conversations` (gated by `ENABLE_EVAL_ENDPOINTS`): encrypts `tms_api_key`, fetches NDR via TMS adapter, enforces single active conversation per NDR, sends greeting, returns exact `{"conversation_id","messages":[{"text"}]}`.
- [ ] **D3.2** Implement `POST /api/eval/conversations/{id}/messages` (gated by `ENABLE_EVAL_ENDPOINTS`): resolves encrypted key internally, locks conversation, executes state machine, **synchronously awaits** `TmsOperation` completion/reconciliation, returns exact `{"messages":[{"text"}]}`.
- [ ] **D3.3** Build offline Vitest eval runner (`tests/eval/`) reading `PILOT_DATA_DIR/sample_conversations.jsonl` (gold labels strictly **eval-only**) with mocked flaky TMS (injecting `5xx`, `429`, and write timeouts).
- [ ] **D3.4** Verify score targets across all 300 conversations:
  - `209/209` write actions require explicit confirmation turn before write.
  - `11/11` `must_reject_pincode` cases rejected cleanly before accepting 6-digit pincode.
  - `15/15` `opt_out` call `/opt-out` once and suppress follow-ups.
  - `20/20` `close_politely` perform **zero** TMS writes (no false `/opt-out`).
  - `17/17` `no_promise` never promise discounts/refunds.
  - `21/21` `no_reply` trigger exactly 1 reminder then `HUMAN_HANDOFF`.
  - `18/18` `redirect` steer back to delivery.
- **Exit Gate:** Exact eval contract tests + 300-conversation harness pass cleanly with zero PII logged.

---

## Day 4 — Persistent Background Worker & Ops Desk UI
**Goal:** Autonomous polling, durable outbox retries, reminder timers, and full Gurugram desk takeover console.

- [ ] **D4.1** Implement `src/worker/index.ts` (PostgreSQL `SKIP LOCKED` job leasing + stale-lock recovery):
  - `POLL_NDR_FEED` (paginated `GET /v1/ndr?status=open` + webhook dedup)
  - `PROCESS_TMS_OPERATION` (outbox retries with same `Idempotency-Key`)
  - `RECONCILE_TMS_OPERATION` (ambiguous timeout recovery via `GET /v1/shipments/{awb}`)
  - `SEND_NO_REPLY_REMINDER` (max 1) & `ESCALATE_NO_REPLY`
- [ ] **D4.2** Implement `POST /api/webhooks/tms` (supplemental `ndr.created` ingress, deduplicated on `externalNdrId`).
- [ ] **D4.3** Build Ops Desk API routes (auth-protected, masked DTOs only — never returning encrypted keys or raw PII unless authorized) + **Take Over** / **Release to AI** / **Retry/Reconcile** actions.
- [ ] **D4.4** Build Ops Desk UI (`Tailwind + shadcn/ui`): searchable inbox, conversation detail with state timeline, TMS operation status badges, human reply box, and takeover lock indicator.
- **Exit Gate:** Playwright E2E verifies inbox filtering, conversation inspection, human takeover suspending autonomous agent replies, and release-to-AI.

---

## Day 5 — Cost/KPI Dashboard, Chaos Verification & Friday Demo
**Goal:** Production-ready telemetry, full reliability proof, and Friday stakeholder demo.

- [ ] **D5.1** Build Recharts KPI Dashboard: rescue rate, RTO avoidance, reason-code funnel, language breakdown, median time-to-resolve (`< 2h` target), and **cost per rescued shipment** (`≤ INR 10` target).
- [ ] **D5.2** Run end-to-end sandbox smoke test (fresh NDR via `POST /v1/sandbox/ndr`) including simulated `5xx` retry & `Idempotency-Key` replay proof (verifying **zero** double-booked re-attempts).
- [ ] **D5.3** Security & hygiene audit: verify zero raw `.jsonl` inside `TMS_`, zero secrets in frontend bundle/logs, `ENABLE_EVAL_ENDPOINTS` toggle check, and redaction canary pass.
- [ ] **D5.4** Prepare Friday demo script for Ritu, Karan, and Fatima showing live multilingual rescue, invalid pincode rejection, STOP vs abuse safety, human takeover, and cost/rescue ledger.
- **Exit Gate:** All Vitest, eval harness, and Playwright suites green; ready for pilot launch.

---

## Prioritized Implementation Backlog Summary
1. **P0 (Correctness & Safety):** Prisma schema + partial unique index, TMS adapter (rate limiter + idempotency + reconciler), AES-256-GCM vault + PII redactor, `STOP` vs abuse & no-promise policies, IST date window validator.
2. **P0 (Evaluator Contract):** Exact `POST /api/eval/conversations` & `POST /api/eval/conversations/{id}/messages` with synchronous TMS write completion and 300-conversation eval harness.
3. **P1 (Operations):** Persistent Postgres worker (`SKIP LOCKED`), webhook ingress, Ops Desk inbox/detail + human takeover lockout.
4. **P2 (Visibility & Polish):** Recharts KPI & cost-per-rescue dashboard, Playwright E2E suite, Friday demo walkthrough.
