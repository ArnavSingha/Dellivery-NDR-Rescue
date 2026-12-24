# Dellivery Mock TMS API Contract

**Source:** Direct `GET https://d2fx6o52qv8n2b.cloudfront.net/` fetched on `2026-12-24T07:29:40Z` (`Content-Type: text/plain; charset=utf-8`, HTTP 200).

## 1. Raw Published Documentation (Verbatim)

```text
Dellivery TMS API (sandbox)
Auth: Authorization: Bearer <key>. Get a key: POST /v1/sandbox/tenants {"name"}.
Limits: 30 requests per minute per key (429 + Retry-After). The service is flaky; retry 5xx.
GET  /v1/ndr?status=open|closed&page=1&per_page=50     NDR events, paginated (next_page null at the end); ?awb= for one
GET  /v1/shipments/{awb}                                shipment, status and timeline
POST /v1/shipments/{awb}/reattempt  {"date":"YYYY-MM-DD","slot":"morning|afternoon|evening","note"}
POST /v1/shipments/{awb}/address    {"line1","landmark","city","pincode"}
POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}
POST /v1/shipments/{awb}/rto        {"reason"}
POST /v1/shipments/{awb}/opt-out    {}
GET  /v1/pincodes/{pincode}         serviceability
POST /v1/webhooks {"url"}           receive ndr.created events
POST /v1/sandbox/ndr {"reason_code","language","customer_name"}  create a fresh NDR for testing
Writes accept an Idempotency-Key header. Re-attempt dates: today to 3 days ahead (IST), not Sunday.
```

## 2. Authentication

- **Mechanism:** HTTP Bearer token: `Authorization: Bearer <key>`.
- **Key provisioning:** `POST /v1/sandbox/tenants` with JSON body `{"name": "<tenant-name>"}`.
- **Tenant isolation:** Per `README.md`, each key gets its own isolated copy of the 2,000 seeded NDR events with its own AWB and NDR ID prefix and fresh attempt times.
- **Secret handling:** Store the tenant API key strictly in environment/secret config (never commit or log).

## 3. Rate Limits & Reliability Characteristics

| Property | Documented Behavior | Client Requirement |
|---|---|---|
| Rate limit | **30 requests/minute per key** | Token-bucket limiter capped below 30 rpm (e.g., 24–28 rpm sustained) with priority queue (live writes/pincode checks > background polls) |
| Throttling response | HTTP `429` with `Retry-After` header | Honor `Retry-After` seconds; never hammer the endpoint during backoff |
| Transient failures | Service is flaky; returns `5xx` | Retry with exponential backoff + jitter |
| Webhook reliability | Drops events sometimes (per Karan in kick-off call) | Always run paginated polling of `GET /v1/ndr` as the source of truth; deduplicate by `ndr_id` |

## 4. Idempotency Contract (Non-Negotiable)

- **Header:** `Idempotency-Key: <deterministic-key>` on every `POST /v1/shipments/{awb}/*` write.
- **Server behavior:** Per Karan, if `Idempotency-Key` is provided, the TMS deduplicates writes on its side. If omitted, retries **duplicate** the write (causing double-booked courier runs and courier penalties).
- **Client rule:**
  1. Generate a **stable, deterministic** `Idempotency-Key` per `(awb, ndr_id, action_type, payload_hash)` and persist it in an outbox/action table **before** issuing the HTTP request.
  2. On `5xx`, timeout, or connection reset, retry with the **exact same `Idempotency-Key`** and **exact same payload**.
  3. **Never** generate a new `Idempotency-Key` when retrying an uncertain/failed write.
  4. **Never** confirm a TMS action to the customer or mark it `SYNCED` until a `2xx` response is verified (and stored).

## 5. Endpoint Inventory

### 5.1 Read Endpoints

| Method & Path | Query / Path Params | Purpose | Notes |
|---|---|---|---|
| `GET /v1/ndr` | `status=open\|closed`, `page=1`, `per_page=50`, optional `awb=<awb>` | List paginated NDR events or fetch one by AWB | `next_page` is `null` at end of pagination |
| `GET /v1/shipments/{awb}` | `awb` | Retrieve shipment details, status, and timeline | Useful for reconciliation & state verification |
| `GET /v1/pincodes/{pincode}` | `pincode` (6-digit string) | Check pincode serviceability | **Must call before** `POST /v1/shipments/{awb}/address` |

### 5.2 Write Endpoints (All accept `Idempotency-Key`)

| Method & Path | Request Body | Business / Validation Rules |
|---|---|---|
| `POST /v1/shipments/{awb}/reattempt` | `{"date":"YYYY-MM-DD","slot":"morning\|afternoon\|evening","note":"..."}` | `date` must be today to +3 days in **IST**, **never Sunday**; `slot` ∈ `{morning, afternoon, evening}` |
| `POST /v1/shipments/{awb}/address` | `{"line1":"...","landmark":"...","city":"...","pincode":"..."}` | `line1`, `landmark`, `pincode` required; verify 6-digit format & serviceability via `GET /v1/pincodes/{pincode}` first |
| `POST /v1/shipments/{awb}/payment-mode` | `{"mode":"prepaid"}` | Only for COD → prepaid conversion after customer confirmation |
| `POST /v1/shipments/{awb}/rto` | `{"reason":"..."}` | Only after explicit refusal/confirmation (never on abuse alone) |
| `POST /v1/shipments/{awb}/opt-out` | `{}` | Immediate on genuine opt-out (`STOP`); suppresses all future outbound messages |

### 5.3 Setup, Webhooks & Testing Endpoints

| Method & Path | Request Body | Purpose |
|---|---|---|
| `POST /v1/sandbox/tenants` | `{"name":"..."}` | Provision sandbox tenant and obtain Bearer API key |
| `POST /v1/webhooks` | `{"url":"..."}` | Register webhook receiver for `ndr.created` events (supplemental to polling) |
| `POST /v1/sandbox/ndr` | `{"reason_code","language","customer_name"}` | Seed a fresh NDR event for live/end-to-end testing |

## 6. Undocumented Contract Details (Must Verify Before/During Integration)

Because the published docs at `/` are concise plain text, the exact JSON response schemas are **not** documented yet and must NOT be guessed. Once a sandbox tenant key is created (post-approval), capture real responses for:
1. Exact pagination envelope keys for `GET /v1/ndr` (besides `next_page`).
2. Exact response payload for `GET /v1/pincodes/{pincode}` (e.g., `serviceable: bool`, `city`, error codes for invalid/unserviceable pincodes).
3. Exact response payloads and HTTP status codes (`200` vs `201` vs `409` vs `422`) for each `POST /v1/shipments/{awb}/*` write, including how idempotent replays behave.
4. Exact webhook payload schema and signature/auth header (if any) for `ndr.created`.
5. Exact validation error response shape for out-of-window dates, Sunday dates, or malformed pincodes.
6. Whether `Idempotency-Key` is scoped per tenant, per endpoint, or globally, and its TTL.
