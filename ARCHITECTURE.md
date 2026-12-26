# Dellivery NDR Rescue — Architecture

**Live App:** https://dellivery-ndr-rescue-rho.vercel.app
**Repository:** https://github.com/ArnavSingha/Dellivery-NDR-Rescue.git

> Deeper specs live in [`docs/architecture.md`](docs/architecture.md), [`docs/database-design.md`](docs/database-design.md), [`docs/conversation-state-machine.md`](docs/conversation-state-machine.md), [`docs/tms-reliability.md`](docs/tms-reliability.md), [`docs/security-design.md`](docs/security-design.md), and [`docs/discovery.md`](docs/discovery.md).

## 1. System Diagram

```mermaid
flowchart TB
    EVAL["Automated Evaluator\nPOST /api/eval/*"] --> API["Next.js App Router\n(Vercel Production)"]
    CUST["Customer Web Chat\n/chat"] --> API
    OPS["Ops Desk Console\n/ops (HttpOnly Cookie)"] --> API

    API --> ORCH["ConversationOrchestrator\n(State Machine + Policy Gates)"]
    ORCH --> PII["Fail-Closed PII Redactor\n& AES-256-GCM Vault"]
    PII --> LLM["Groq / OpenAI-Compat LLM\nextractTurn + composeReply\n(PlaybookRetriever)"]
    ORCH --> EXEC["TmsOperationExecutor\n(Idempotency-Key + Reconciler)"]
    EXEC --> LIMIT["PostgresTmsRateLimiter\n(30 rpm max / 25 sustained)"]
    LIMIT --> TMS["Dellivery Mock TMS\n(REST API, flaky 5xx)"]

    ORCH --> DB[("Neon PostgreSQL 16\nState + Outbox + Jobs + Audit")]
    EXEC --> DB
    WORKER["Background Worker\nnpm run worker:start\n/ POST /api/cron/worker"] --> DB
    WORKER --> EXEC
```

## 2. Core Data Model (PostgreSQL 16 + Prisma)
14 domain tables + 1 shared rate-limit bucket table (`prisma/schema.prisma`, 2 migrations):
- **Catalog & Policy:** `Brand`, `BrandConfiguration`
- **Shipments & NDRs:** `Shipment`, `NdrEvent`, `ShipmentTimelineEvent`
- **Conversations:** `Conversation` (partial unique index prevents duplicate active conversations per NDR), `Message` (encrypted raw + masked display text), `ConversationState` (persisted `proposedDateIst`, `proposedSlot`, `proposedAddressEnc`, `proposedAddressPincode`, `detectedLanguage`, `reminderSentCount`), `RescueOutcome`
- **Safety & Operations:** `CustomerConsent`, `OptOut`, `HumanHandoff`
- **Reliability & Outbox:** `TmsOperation` (persistent `Idempotency-Key`, lifecycle `PENDING → IN_FLIGHT → UNKNOWN → SUCCEEDED / FAILED / NEEDS_REVIEW`), `ScheduledJob` (`SELECT ... FOR UPDATE SKIP LOCKED`), `TmsRateLimitBucket`

## 3. Key Trade-Offs & Decisions
- **Modular monolith + PostgreSQL outbox (over microservices/Redis):** Keeps state transitions and `TmsOperation` persistence atomic in one DB transaction, eliminates extra infra, and lets `POST /api/eval/conversations/{id}/messages` finish TMS write-back synchronously before returning HTTP 200.
- **Hybrid NLU + hard code gates (over free-form LLM tool calling):** `extractTurn()` parses messy typos/relative dates/partial addresses as *untrusted Zod-validated proposals*. Code strictly enforces pincode serviceability, Sunday/cutoff rules (IST), brand policies, `OPT_OUT`, and explicit `AWAITING_CONFIRMATION`.
- **`LocalPlaybookRetriever` (over vector-DB RAG):** Live shipment state comes strictly from exact SQL/TMS lookups (0% hallucination risk). Lightweight typed playbooks inject brand tone + curated EN/HI/Hinglish/Tamil WhatsApp examples with zero embedding latency/cost; interface swaps cleanly to `pgvector` at 2,000-brand scale.
- **Webhooks deferred at `501`:** The mock TMS documentation does not define a webhook signature scheme, so unsigned ingress is blocked and ingestion relies on paginated polling (`GET /v1/ndr`).
- **Hosting ($0 forever Vercel + Neon):** All synchronous evaluator hooks, `/chat`, and `/ops` run on Vercel + Neon PostgreSQL 16. Background polling/reminders run via `npm run worker:start` on a non-serverless host or via the `CRON_SECRET`-protected `POST /api/cron/worker` endpoint.
- **TMS action synced vs. physical delivery:** Ops KPIs explicitly separate verified TMS updates (`REATTEMPT_SCHEDULED`, `ADDRESS_UPDATED`, `PREPAID_SWITCHED`) from actual physical delivery completion.
