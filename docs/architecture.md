# Dellivery NDR Rescue — System Architecture

## 1. Architectural Style & Core Decisions

Dellivery NDR Rescue is designed as a **modular monolith** in **Next.js + TypeScript**, backed by **PostgreSQL + Prisma**, with a **persistent background worker** executing durable jobs and TMS outbox operations from PostgreSQL (`ScheduledJob` and `TmsOperation`).

### Why Modular Monolith + Postgres Outbox (vs. Microservices / External Queue)?
- **5-day pilot velocity with production discipline:** Single codebase, shared Zod schemas and Prisma types, atomic DB transactions between conversation state updates and outbox writes (`TmsOperation`).
- **Zero extra infra dependency:** PostgreSQL provides `SELECT ... FOR UPDATE SKIP LOCKED` for durable job leasing, rate-limit coordination, and outbox processing—eliminating Redis/Kafka operational overhead while staying horizontally safe.
- **Exact synchronous guarantee for eval endpoints:** The evaluation message endpoint can execute the state transition and await the specific `TmsOperation` record to reach terminal status (`SYNCED` or verified failure) before returning HTTP 200—without distributed choreography races.

### Technology Stack
| Layer | Technology | Role |
|---|---|---|
| Framework & API | Next.js (App Router) + TypeScript | Web UI, Ops Desk, API routes, exact eval endpoints |
| Validation | Zod | Strict runtime contracts at API, TMS, LLM, and config boundaries |
| Database & ORM | PostgreSQL + Prisma | Single source of truth, outbox, durable job queue, audit trail |
| Background Worker | Persistent Node.js/TypeScript worker process | Polling `GET /v1/ndr`, processing `TmsOperation` outbox, reminder timers, reconciliation |
| UI & Charts | Tailwind CSS + shadcn/ui + Recharts | Ops desk inbox, human takeover console, rescue KPI & cost dashboards |
| Testing | Vitest + Playwright | Unit/state-machine/adapter/eval-harness tests + E2E ops desk flows |

### Data & Workspace Hygiene
- Original pilot pack remains **untouched** at `C:\Users\arnav\Downloads\1797841775583-dellivery_pack_v1.1\`.
- Referenced exclusively via `PILOT_DATA_DIR` environment variable; **no raw customer dataset is copied into the OneDrive workspace**.
- Gold labels from `sample_conversations.jsonl` are restricted to the offline Vitest evaluation harness (`tests/eval/`) and are **never imported or read by runtime code**.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph External["External Systems"]
        EVAL["Automated Evaluator\n(HTTP Client)"]
        TMS["Dellivery Mock TMS\n(30 req/min, flaky 5xx)"]
        LLM["LLM Provider\n(Masked Prompts Only)"]
        WEBHOOK["TMS Webhook\n(ndr.created - unreliable)"]
        OPS["Gurugram NDR Desk\n(40 Ops Agents)"]
    end

    subgraph App["Dellivery NDR Rescue (Modular Monolith)"]
        subgraph NextJS["Next.js App Server"]
            EVAL_API["Eval API\nPOST /api/eval/conversations\nPOST /api/eval/conversations/:id/messages"]
            WH_API["Webhook Ingress\nPOST /api/webhooks/tms"]
            OPS_API["Ops Desk API\n(Auth Protected)"]
            UI["Ops Desk & Analytics UI\n(Tailwind + shadcn/ui + Recharts)"]
        end

        subgraph Core["Domain Modules (src/modules/*)"]
            INGEST["NDR Ingestion Module\n(Dedup & Normalize)"]
            CONV["Conversation Orchestrator\n(State Machine & Guards)"]
            LANG["Language & Intent Engine\n(en/hi/hinglish/ta, PII-masked)"]
            RULES["Deterministic Policy Engine\n(IST Window, No-Promise, STOP vs Abuse)"]
            TMS_ADAPT["TMS Adapter\n(Limiter, Backoff, Idempotency)"]
            CRYPTO["Crypto & PII Vault\n(AES-256-GCM + Redaction)"]
            COST["Cost & Metrics Ledger\n(INR / Rescued Shipment)"]
        end

        subgraph Worker["Persistent Background Worker"]
            POLL["NDR Poller\n(GET /v1/ndr paginated)"]
            OUTBOX["Outbox Processor\n(TmsOperation)"]
            TIMER["Reminder & Timeout Runner\n(ScheduledJob)"]
            RECON["Ambiguous Write Reconciler\n(GET /v1/shipments/:awb)"]
        end
    end

    DB[("PostgreSQL\n(State + Outbox + Jobs + Audit)")]

    EVAL --> EVAL_API
    WEBHOOK --> WH_API
    OPS --> UI --> OPS_API
    EVAL_API --> CONV
    WH_API --> INGEST
    OPS_API --> CONV

    CONV --> LANG --> CRYPTO --> LLM
    CONV --> RULES
    CONV --> COST
    CONV --> TMS_ADAPT

    INGEST --> DB
    CONV --> DB
    OUTBOX --> DB
    POLL --> DB
    TIMER --> DB
    RECON --> DB

    POLL --> TMS_ADAPT
    OUTBOX --> TMS_ADAPT
    RECON --> TMS_ADAPT
    TMS_ADAPT --> TMS
```

---

## 3. Modular Monolith Package Layout (Target — Not Yet Created)

```text
src/
├── app/
│   ├── api/
│   │   ├── eval/conversations/route.ts               # Exact eval contract (gated by ENABLE_EVAL_ENDPOINTS)
│   │   ├── eval/conversations/[id]/messages/route.ts # Exact eval contract (waits for TMS writes)
│   │   ├── webhooks/tms/route.ts                     # Supplemental ndr.created receiver
│   │   ├── ops/...                                   # Desk list, thread view, takeover, release, analytics
│   │   └── health/route.ts                           # Liveness/readiness (no secrets)
│   ├── (ops)/                                        # Ops desk inbox, conversation detail, KPI dashboard
├── modules/
│   ├── ingestion/         # Paginated polling, webhook dedup, Shipment/NdrEvent upsert
│   ├── conversation/      # State machine transitions, concurrency lock, human takeover guard
│   ├── policy/            # Deterministic rules: IST dates, no Sundays, slot check, no-promise, STOP vs abuse
│   ├── language/          # en/hi/hinglish/ta detection, switch tracking, templates, PII-safe LLM wrapper
│   ├── tms/               # Typed adapter, shared 30 rpm token bucket, retries, Idempotency-Key, reconciliation
│   ├── security/          # AES-256-GCM credential vault, PII redaction/tokenization, redacted logger
│   ├── handoff/           # HumanHandoff creation, takeover lock, SLA tracking
│   └── analytics/         # Rescue metrics, RTO funnel, cost per rescued shipment (INR)
├── worker/
│   └── index.ts           # Persistent loop: NDR poll, TmsOperation outbox, ScheduledJob runner, reconciler
├── lib/
│   ├── db.ts              # Prisma client singleton
│   ├── env.ts             # Zod-validated env vars (PILOT_DATA_DIR, TMS_BASE_URL, encryption keys, flags)
│   └── time.ts            # Asia/Kolkata helpers (never trusts old event timestamps)
└── tests/
    ├── unit/              # Policy, state machine, PII masking, crypto, idempotency
    ├── integration/       # DB constraints, worker leases, mocked TMS flaky 5xx/429/timeout
    ├── eval/              # Offline 300-conversation harness reading PILOT_DATA_DIR
    └── e2e/               # Playwright Ops Desk + takeover flows
```

---

## 4. Evaluation Endpoint Design (Exact Contract Preserved)

Both endpoints are **gated by `ENABLE_EVAL_ENDPOINTS=true`** (return `404` when disabled).

### 4.1 `POST /api/eval/conversations`
- **Request:** `{"awb": "...", "tms_api_key": "..."}` (validated with Zod).
- **Flow:**
  1. Encrypt `tms_api_key` using AES-256-GCM (`CREDENTIAL_ENCRYPTION_KEY`) and store on the tenant/conversation context (`Conversation.encryptedTmsApiKey` + key version/nonce/authTag). Never return or log the key.
  2. Call `GET /v1/ndr?awb={awb}` (and optionally `GET /v1/shipments/{awb}` if needed) via the TMS adapter using the provided key to fetch authoritative NDR data (no fabricated fields).
  3. Upsert `Brand`, `Shipment`, `NdrEvent`.
  4. Check `OptOut` suppression for the shipment/phone hash; check for an existing active `Conversation` for `ndr_event_id` (enforce partial unique index — **never create duplicate active conversations**).
  5. Create `Conversation` + initial `ConversationState` (`INITIATED` → `WAITING_FOR_CUSTOMER`), select initial greeting language (`preferred_language` if valid, otherwise neutral English/bilingual fallback — **never inferred from city**), persist outbound `Message`, record estimated cost.
  6. Return HTTP `200`:
     ```json
     {"conversation_id": "<uuid>", "messages": [{"text": "..."}]}
     ```

### 4.2 `POST /api/eval/conversations/{id}/messages`
- **Request:** `{"text": "..."}` (validated with Zod).
- **Flow (synchronous completion guarantee):**
  1. Load `Conversation` + `ConversationState` + decrypt stored `tms_api_key` strictly in server memory (never ask evaluator for the key again).
  2. Acquire row-level lock (`FOR UPDATE`) on `Conversation` to prevent concurrent turn races or double writes.
  3. If `Conversation.humanTakeoverActive == true`, persist inbound `Message`, **suspend autonomous actions**, and return empty/handoff-ack messages per policy without touching TMS.
  4. If `ConversationState.state == OPTED_OUT`, persist inbound `Message` and suppress any further outbound messages or reminders.
  5. Run deterministic **STOP vs. Abuse vs. Discount/Refund** guards + dynamic language detector + PII redactor → structured intent extraction (LLM sees masked text only).
  6. Advance state machine. When a customer-impacting write is confirmed (or genuine `opt_out` triggers), persist `TmsOperation` with a deterministic `Idempotency-Key` in PostgreSQL **before** calling TMS.
  7. **Synchronously execute/await** that `TmsOperation` through the TMS adapter (including retries with the **same** `Idempotency-Key` and reconciliation on ambiguous timeout) **before sending the HTTP response**.
  8. Only after TMS returns verified `2xx` (or reconciliation confirms applied state) commit `RescueOutcome`, transition to `RESOLVED` / `RTO_CONFIRMED` / `OPTED_OUT`, append confirmation message, and return HTTP `200`:
     ```json
     {"messages": [{"text": "..."}]}
     ```
  9. If a TMS write fails permanently or remains ambiguous after bounded retries, do **not** claim success to the customer; create a `HumanHandoff`, keep `TmsOperation` visible for retry/reconciliation, and reply with a safe holding message.

```mermaid
sequenceDiagram
    participant E as Evaluator
    participant API as Eval API Route
    participant DB as PostgreSQL
    participant SM as State Machine + Guards
    participant TMS as TMS Adapter -> Mock TMS

    E->>API: POST /api/eval/conversations {awb, tms_api_key}
    API->>TMS: GET /v1/ndr?awb=...
    TMS-->>API: NDR event JSON
    API->>DB: Encrypt key, upsert NDR/Shipment, create Conversation + greeting
    API-->>E: 200 {conversation_id, messages:[{text}]}

    E->>API: POST /api/eval/conversations/{id}/messages {text}
    API->>DB: Lock Conversation + decrypt tms_api_key
    API->>SM: PII mask -> language/intent -> policy check
    SM-->>API: Proposed action / Confirmation needed
    API->>DB: Persist Message + State (+ TmsOperation with Idempotency-Key if authorized)
    alt Authorized TMS write
        API->>TMS: Execute TmsOperation (same Idempotency-Key on retry)
        TMS-->>API: 2xx verified (or reconcile timeout)
        API->>DB: Mark SYNCED, write RescueOutcome, state=RESOLVED
    end
    API-->>E: 200 {messages:[{text}]}
```

---

## 5. Ops Desk & Cost Observability
- **Inbox View:** Filter by state, `reason_code`, language, brand, `humanTakeoverActive`, failed/ambiguous `TmsOperation`.
- **Conversation View:** Full message transcript (PII masked by default for non-privileged roles), state timeline, `ShipmentTimelineEvent`, TMS operation status & retry/reconcile controls, **Take Over** / **Release to AI** toggle.
- **KPI Dashboard (Recharts):** Rescue rate, RTO avoidance count, reason-code funnel, language distribution, median time-to-resolve (target `< 2h`), and **cost per rescued shipment** (target `≤ INR 10` per rescued shipment, tracking LLM token cost + messaging unit cost).

---

## 6. Key Architectural Trade-Offs

| Decision | Trade-Off | Mitigation |
|---|---|---|
| PostgreSQL-backed outbox/jobs vs. Redis/BullMQ | Slightly higher DB write load and polling latency (e.g., 1–2s) | Indexed `ScheduledJob`/`TmsOperation` queries with `SKIP LOCKED`; zero extra ops infra |
| Sync await on eval message endpoint | HTTP latency spikes during TMS `5xx`/`429` retries | Bounded retry budget inside request window; durable outbox persists state even if client disconnects |
| Deterministic policy layer before/after LLM | More explicit code paths to maintain | Prevents unauthorized discounts/refunds, false `STOP` opt-outs, and invalid dates/pincodes |
| Encrypted `tms_api_key` per conversation/tenant | Key rotation requires versioned envelope metadata | Store `keyVersion` alongside AES-256-GCM ciphertext, IV, and auth tag |
| No raw pilot data inside OneDrive repo | Dev machine must set `PILOT_DATA_DIR` locally | Validated at startup/eval-runner time via Zod with clear error message |

---

## 7. Scope Boundaries (Pilot vs. Deferred)
- **In Scope (5-day pilot):** NDR polling + webhook ingress, 5-reason multilingual state machine, TMS adapter with shared rate limiter & idempotency, PII masking & encrypted keys, exact eval endpoints, 300-conversation eval harness, Ops Desk UI with takeover, cost/KPI dashboard.
- **Deferred (Post-Pilot):** Real WhatsApp Business API (BSP) transport, automated payment-link settlement webhook (not provided by mock TMS), multi-region active-active failover, RBAC SSO/SAML integration, automated brand billing reconciliation.
