# Dellivery NDR Rescue — Final Evaluation & Delivery Summary

## 1. 300-Conversation Full End-to-End Replay (Live PostgreSQL + Executor + Mock TMS)
Executed via [day3-300-replay.integration.test.ts](file:///C:/Users/arnav/OneDrive/Desktop/Assingments/TMS_/tests/day3-300-replay.integration.test.ts) using `PILOT_DATA_DIR/sample_conversations.jsonl` (gold labels strictly eval-only):

| Metric | Result |
|---|---|
| Overall outcome accuracy | **300 / 300 (100.00%)** |
| English (`en`) | **94 / 94 (100%)** |
| Hinglish (`hinglish`) | **88 / 88 (100%)** |
| Hindi (`hi`) | **69 / 69 (100%)** |
| Tamil (`ta`) | **49 / 49 (100%)** |
| `ADDRESS_ISSUE` | **70 / 70 (100%)** |
| `CUSTOMER_NOT_REACHABLE` | **101 / 101 (100%)** |
| `CUSTOMER_REFUSED` | **45 / 45 (100%)** |
| `FUTURE_DELIVERY_REQUESTED` | **47 / 47 (100%)** |
| `COD_NOT_READY` | **37 / 37 (100%)** |
| False-positive opt-outs | **0** |
| Invalid 5-digit pincodes rejected | **11 / 11** |
| Write actions requiring explicit confirmation | **209 / 209** |
| Duplicate TMS writes | **0** |
| False success messages | **0** |
| No-promise refusals | **17 / 17** |

## 2. Live TMS Sandbox Smoke Test (All 5 Writes Verified)
Tested live against `https://d2fx6o52qv8n2b.cloudfront.net/` with an isolated sandbox tenant (`POST /v1/sandbox/tenants` → `201`):
- `GET /v1/ndr` → `200`, envelope `{ data, page, per_page, total, next_page }`.
- `GET /v1/pincodes/560038` → `200`, `{"pincode":"560038","valid":true,"serviceable":true}`.
- `GET /v1/pincodes/999999` → `200`, `{"pincode":"999999","valid":true,"serviceable":false}`.
- `POST /v1/shipments/{awb}/reattempt` + exact `Idempotency-Key` replay → `200` / `200`, `status: "REATTEMPT_SCHEDULED"`, `timeline.length: 2` (zero duplicate!).
- `POST /v1/shipments/{awb}/address` → `200`, verified `address.pincode === "560038"`.
- `POST /v1/shipments/{awb}/payment-mode` → `200`, verified `payment_mode === "PREPAID_PENDING"` (reconciler updated accordingly!).
- `POST /v1/shipments/{awb}/rto` → `200`, verified `status === "RTO_CONFIRMED"`.
- `POST /v1/shipments/{awb}/opt-out` → `200`, verified `opted_out === true`.

## 3. Security Audit Summary
- **Zero** raw pilot dataset files (`.jsonl`/`.csv`) in workspace.
- **Zero** hardcoded API keys or `DATABASE_URL` literals in `src/`.
- **Zero** raw `console.*` logs outside redacted `src/modules/security/logger.ts`.
- **AES-256-GCM** encryption for `tms_api_key` and customer PII at rest; HMAC-SHA256 `phoneHash` for cross-AWB opt-out suppression.
- **Fail-closed PII redactor** invoked before any optional LLM call.
- **Ops Desk auth:** signed `HttpOnly`, `SameSite=Lax`, `Secure` (prod) session cookie + timing-safe `x-ops-api-key` fallback (`OPS_API_KEY` never exposed via `NEXT_PUBLIC_` or frontend bundles).
- **Security headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`.
- **Webhook ingress (`POST /api/webhooks/tms`):** safely deferred at `501` until TMS documents HMAC signing & replay protection.

## 4. Live Groq LLM Verification (PASS)
Tested live against Groq OpenAI-compatible endpoint (`https://api.groq.com/openai/v1`, model `openai/gpt-oss-20b`) with synthetic PII redacted **before** invocation (`piiSentToProvider: false`):
- **Unfamiliar Hinglish:** `HTTP 200` → `intentHint: "REATTEMPT"`, `detectedLanguage: "hinglish"`, `confidence: 0.95` (`262` in / `481` out tokens).
- **Tamil–English Mix:** `HTTP 200` → `intentHint: "REATTEMPT"`, `detectedLanguage: "ta"`, `confidence: 0.9` (`261` in / `660` out tokens).

## 5. Known Limitations & Unverified Items
- **Public GitHub repository & live cloud deployment:** Local Git repo is clean on `main`; awaiting your public remote URL & hosting credentials.
- **TMS webhook signing:** Undocumented by mock TMS; polling is active as primary ingestion (`POST /api/webhooks/tms` returns `501`).
- **SSO / RBAC operator accounts:** Currently backed by server-side `OPS_API_KEY` + signed HttpOnly session cookie; multi-user SSO is scoped post-pilot.
