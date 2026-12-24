# Dellivery NDR Rescue — 5-Minute Demo Script & Q&A

## 5-Minute Walkthrough

### 1. Business Problem (0:00 – 0:40)
- ~18% of COD shipments fail on first delivery attempt (NDR).
- Gurugram's 40-person desk reaches ~35% of customers too late; each RTO costs ₹150–₹200 in two-way freight.
- **Pilot goals:** reach customers within 30 minutes in their language, fix reschedule/address/prepaid issues, write validated outcomes to the TMS, give ops full takeover visibility, and keep cost ≤ ₹10/rescued shipment.

### 2. System Architecture (0:40 – 1:20)
- **Modular monolith:** Next.js (App Router, TypeScript strict) + PostgreSQL + Prisma + separate persistent Node.js worker (`SKIP LOCKED`).
- **Safety boundaries:** AES-256-GCM encrypted TMS credentials at rest, fail-closed PII redaction before any LLM call, deterministic policy guards (`STOP` vs. abuse, no-promise, IST date/Sunday check), PostgreSQL-shared 30 rpm rate limiter (25 rpm sustained).
- **Exact eval APIs preserved:** `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages`.

### 3. Customer Unreachable & Hinglish Flow (1:20 – 2:30)
- Open a `CUSTOMER_NOT_REACHABLE` NDR (with `preferred_language = null` → defaults to English, **never** guesses from city).
- Customer replies in Hinglish (`"Kal subah bhejo"`) → language switches dynamically to `hinglish`.
- Bot validates `Asia/Kolkata` window (`today..+3`, non-Sunday) and **proposes** action without writing yet (`AWAITING_CONFIRMATION`).
- Customer confirms (`"Haan sahi hai"`) → `CustomerConsent` recorded → `TmsOperation` persisted with deterministic `Idempotency-Key` → live TMS write verified → `"Confirmed!"` reply sent.

### 4. Lost-Response Reliability (2:30 – 3:15)
- Show `TmsOperationExecutor` handling `AbortError` / timeout after a server-side write succeeded:
  - Status moves to `UNKNOWN` (never blindly re-POSTs, never tells the customer `"Confirmed!"`).
  - Reconciler calls `GET /v1/shipments/{awb}` and checks live-verified fields (`REATTEMPT_SCHEDULED` + `next_attempt`, `PREPAID_PENDING`, `opted_out`, `address.pincode`, `RTO_CONFIRMED`).
  - If proven applied → `SUCCEEDED` with **zero duplicates**. If inconclusive → `NEEDS_REVIEW` + `HumanHandoff`.

### 5. Human Takeover & Ops Desk (3:15 – 4:15)
- Open `/ops` Overview (KPI cards with explicit formulas distinguishing synced rescue actions from physical delivery).
- Open `/ops/inbox` → filter by reason/language/AWB → click into `/ops/conversations/[id]`.
- Click **Take Over** → locks autonomous actions, cancels pending reminders, logs operator + timestamp.
- Show **Release to AI** refusing release if unresolved `NEEDS_REVIEW` TMS operations remain.

### 6. Trade-offs & Week-1 Improvements (4:15 – 5:00)
- Summarize 300/300 replay accuracy, 0 false opt-outs, 0 duplicate writes, live sandbox verification across all 5 write endpoints, and clear roadmap for webhook HMAC signing (once TMS documents it) + SSO/RBAC + Playwright browser suite.

---

## Prepared Stakeholder Q&A

1. **Why a modular monolith?**
   Fastest path to production-grade correctness in 5 days: shared Zod/Prisma types, atomic DB transactions between state and outbox (`TmsOperation`), zero Redis/Kafka ops burden, and synchronous wait capability on `/api/eval/conversations/{id}/messages`.
2. **How do you prevent duplicate writes?**
   Three layers: (1) unique `(conversationId, intentKey)` prevents duplicate operations for the same intent, (2) deterministic `Idempotency-Key` persisted **before** the HTTP call and reused across every retry, and (3) PostgreSQL row lease (`FOR UPDATE SKIP LOCKED` with explicit `AT TIME ZONE 'UTC'`) prevents two workers from executing the same operation concurrently.
3. **What happens when the TMS loses a write response?**
   It enters `UNKNOWN`, queries `GET /v1/shipments/{awb}`, and reconciles only against live-verified fields. If proven applied → `SUCCEEDED`. If inconclusive → `NEEDS_REVIEW` + `HumanHandoff` — never falsely confirming success to the customer.
4. **How do you handle missing `preferred_language`?**
   `613/2,000` NDRs have `preferred_language = null`. We default the initial greeting to English (**never** inferring from city or pincode), then dynamically detect `en`, `hi`, `hinglish`, or `ta` on every inbound turn.
5. **How do you distinguish `STOP` from abuse?**
   Standalone exact `"STOP"` / `"unsubscribe"` and explicit non-abusive messaging-stop phrases (`"stop bhejna band karo"`) trigger `OPT_OUT`. Abusive phrases containing `"stop"` (e.g., `"You people are useless idiots, stop wasting my time"`) route to `ABUSE_CLOSE_POLITELY` (`CLOSED`, **zero** `/opt-out` write).
6. **How do you measure rescued shipments?**
   `rescueActionsCompleted` counts synced `REATTEMPT_SCHEDULED`, `ADDRESS_UPDATED`, and `PREPAID_SWITCHED` outcomes (`rescueActionRatePct = rescueActionsCompleted / contactedShipments * 100`). We explicitly do **not** claim physical delivery unless the TMS reports delivery completion.
7. **What would you improve in the first week post-pilot?**
   Add Playwright browser E2E suite in CI, enable `POST /api/webhooks/tms` once Dellivery TMS documents HMAC signing + replay headers, add SSO/RBAC operator sessions, connect a zero-retention LLM provider for messy free-text edge cases, and add automated Slack/PagerDuty alerts for `NEEDS_REVIEW` operations.
