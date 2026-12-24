# Dellivery NDR Rescue — TMS Reliability & Integration Design

## 1. Dedicated TMS Adapter (`src/modules/tms/`)

All communication with `https://d2fx6o52qv8n2b.cloudfront.net` is isolated behind a single typed adapter interface (`TmsClient`). Domain logic and API routes **never** call `fetch()` against the TMS directly.

### Components
1. **Auth Injector:** Decrypts per-tenant/conversation `tms_api_key` in memory only; attaches `Authorization: Bearer <key>`.
2. **Shared Rate Limiter:** Enforces **≤ 30 requests/minute per `tmsKeyHash`** across both Next.js API requests and the background worker (using a PostgreSQL-coordinated token bucket / sliding window so multiple processes share the budget cleanly).
   - Sustained target: **25 req/min** (5 req/min headroom for interactive eval/ops writes).
   - Priority lanes: **P0** live confirmed writes & pincode checks → **P1** eval `GET /v1/ndr?awb=...` → **P2** background pagination & reconciliation.
3. **Retry & Backoff Engine:**
   - `429 Too Many Requests`: Honor `Retry-After` header (seconds or HTTP-date); add small jitter (100–400 ms). Pause bucket for that `tmsKeyHash`.
   - `5xx` (transient): Exponential backoff (`500ms * 2^(attempt-1)` capped at `15s`) + full jitter.
   - `4xx` (except `429` and `408`): Treat as non-retryable (`FAILED_PERMANENT`) — e.g., bad pincode/date payload must be fixed, not retried blindly.
   - Network timeout / connection reset on **write**: **Never** assume failure — enter **ambiguous timeout reconciliation**!
4. **Pagination Engine (`GET /v1/ndr`):**
   - `per_page=50`; iterate `page=1, 2, ...` until `next_page === null`.
   - For the seeded **2,000 NDR events**, full ingestion requires **40 calls** (~1.6 minutes at 25 req/min).
   - Persist cursor progress in `ScheduledJob.payload` so worker restarts resume cleanly without re-fetching from page 1.
5. **Dual-Channel Ingestion (Polling + Webhooks):**
   - Register `POST /v1/webhooks {"url": "..."}` as a low-latency hint for `ndr.created`.
   - **Always** run scheduled polling of `GET /v1/ndr?status=open` regardless, because webhooks are known to drop events.
   - Deduplicate both channels identically on `NdrEvent.externalNdrId` (`UNIQUE`).

---

## 2. Idempotent Write Protocol (Non-Negotiable)

```mermaid
sequenceDiagram
    participant C as Conversation Orchestrator
    participant DB as PostgreSQL (TmsOperation)
    participant A as TMS Adapter
    participant T as Mock TMS

    C->>DB: 1. TX: Insert TmsOperation(PENDING, deterministic Idempotency-Key) + State(WRITE_PENDING)
    A->>DB: 2. Mark IN_FLIGHT, increment attemptCount
    A->>T: 3. POST /v1/shipments/{awb}/{action}\nHeader: Idempotency-Key: <same key>
    alt HTTP 2xx
        T-->>A: 200/201 OK
        A->>DB: 4a. Mark SYNCED, verifiedAt=now(), RescueOutcome, State=RESOLVED/RTO_CONFIRMED/OPTED_OUT
    else HTTP 429 or 5xx
        T-->>A: 429 (Retry-After) or 5xx
        A->>DB: 4b. Mark FAILED_RETRYABLE, set nextRetryAt (SAME Idempotency-Key!)
        Note over A,T: Retry with exact same key & payload
    else Timeout / Socket Reset (Ambiguous)
        A->>DB: 4c. Mark AMBIGUOUS_NEEDS_RECONCILE
        A->>T: 5. GET /v1/shipments/{awb}
        alt State reflects write applied
            A->>DB: 6a. Mark RECONCILED_APPLIED, verifiedAt=now(), State=RESOLVED
        else State does not reflect write
            A->>DB: 6b. Retry POST with EXACT SAME Idempotency-Key
        else Cannot determine safely
            A->>DB: 6c. Open HumanHandoff (AMBIGUOUS_TMS_TIMEOUT)
        end
    end
```

### Deterministic `Idempotency-Key` Construction
```text
idempotencyKey = sha256(
  `${tenantKeyHash}:${awb}:${externalNdrId}:${operationType}:${canonicalPayloadHash}`
).slice(0, 48)
```
- **Stored before the first HTTP call.**
- **Never regenerated** on retry, timeout, worker crash, or reconciliation replay.
- **Never confirm success to the customer** unless status is `SYNCED` or `RECONCILED_APPLIED`.

---

## 3. Timezone & Date Scheduling Rules (`Asia/Kolkata`)

- All scheduling validations compute `todayIst` from **current wall-clock time (`new Date()`)** formatted in `Asia/Kolkata` (`UTC+05:30`).
- **Never** derive the allowed re-attempt window from `NdrEvent.attemptedAt` (seeded pilot data contains dates like `2026-12-11`–`2026-12-16` including Sunday `2026-12-13`).
- Rules enforced before creating any `REATTEMPT` `TmsOperation`:
  1. Format: `YYYY-MM-DD`.
  2. Window: `0 <= (requestedDateIst - todayIst) <= 3` days.
  3. **Sunday prohibition:** Reject if `requestedDateIst` falls on Sunday (`dayOfWeek === 0` in IST).
  4. Slot enum: `morning | afternoon | evening`.
  5. Compute the next 3 valid non-Sunday candidate dates dynamically when offering options to the customer.

---

## 4. Failure Recovery Matrix

| Failure Scenario | Detection | System Action | Customer Message |
|---|---|---|---|
| `429 Rate Limit` | HTTP 429 + `Retry-After` | Pause key bucket; retry same op with same key | Wait (sync eval) or holding msg if budget exceeded |
| `5xx Transient Error` | HTTP 500–504 | Exponential backoff + jitter; **same `Idempotency-Key`** | Confirm **only after** `2xx` |
| `Timeout / Reset` on write | AbortError / ECONNRESET | `AMBIGUOUS_NEEDS_RECONCILE` → `GET /v1/shipments/{awb}` → retry with **same key** if unapplied | Never claim success until verified |
| `4xx` Validation Error | HTTP 400 / 422 | `FAILED_PERMANENT`; open `HumanHandoff`; inspect payload | Safe apology + ops escalation |
| Invalid / Unserviceable Pincode | Regex fail or `GET /v1/pincodes/{pin}` | Increment `invalidPincodeAttempts`; ask customer for valid 6-digit pincode | Polite correction prompt |
| Dropped Webhook | Periodic poll finds unseen `externalNdrId` | `POLL_NDR_FEED` ingests and deduplicates safely | Normal outreach |
| Worker Crash Mid-Outbox | Stale `lockedAt` > lease TTL (60s) | Reclaim job via `SKIP LOCKED`; resume `TmsOperation` with **same key** | No duplicate writes |
| Eval Request Budget Exceeded | Bounded sync wait reached (e.g., 25s) | Keep `TmsOperation` in `PENDING`/`FAILED_RETRYABLE` for background worker; open alert | Honest holding msg (never false confirmation) |

---

## 5. Verification Checklist (No Invented Responses)

Because `https://d2fx6o52qv8n2b.cloudfront.net/` serves concise plain text without an OpenAPI schema, the adapter parses responses defensively with **tolerant Zod schemas** and logs **redacted structural keys** during integration testing to confirm:
- Exact pagination envelope keys for `GET /v1/ndr` (beyond `next_page`).
- Exact field name indicating serviceability in `GET /v1/pincodes/{pincode}`.
- Exact status/timeline structure of `GET /v1/shipments/{awb}` for reconciliation assertions.
- Exact `200`/`201`/`409` idempotency replay behavior on write endpoints.
