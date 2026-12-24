# Dellivery NDR Rescue — Security, Privacy & Compliance Design

## 1. Non-Negotiable Security Principles
1. **Zero customer PII in third-party LLM prompts or logs** (Legal mandate from `client_brief.md` & `kickoff_transcript.md`).
2. **Encrypted credentials at rest** — `tms_api_key` is never stored in plaintext, never returned by any API, and never sent to the browser.
3. **Strict opt-out (`STOP`) compliance** — Immediate TMS opt-out + internal suppression by both `customerPhoneHash` and `awb`.
4. **Hard human takeover lockout** — Autonomous agent actions, LLM calls, reminders, and TMS writes are strictly disabled while `humanTakeoverActive == true`.
5. **No public raw dataset exposure** — Pilot pack stays outside the OneDrive workspace (`PILOT_DATA_DIR`) and is never served by Next.js `public/` or API routes.

---

## 2. PII Classification & Redaction Pipeline

| Data Element | Classification | DB Storage | LLM Prompt Allowed? | App Logs Allowed? | Default Ops UI |
|---|---|---|---|---|---|
| `customer.name` | Direct PII | AES-256-GCM (`customerNameEnc`) | **No** (`[CUSTOMER_NAME]`) | **No** | Masked unless privileged |
| `customer.phone` | Direct PII | AES-256-GCM (`customerPhoneEnc`) + `HMAC-SHA256` hash | **No** (`[PHONE]`) | **No** | Last-2 digits masked |
| `address.line1` | Direct PII | AES-256-GCM (`addressLine1Enc`) | **No** (`[ADDRESS_LINE1]`) | **No** | Masked unless privileged |
| `address.landmark` | PII-adjacent | AES-256-GCM (`addressLandmarkEnc`) | **No** (`[LANDMARK]`) | **No** | Masked unless privileged |
| `address.pincode` | Geo / Validation | Plaintext 6-digit string (indexed) | Masked for LLM; validated locally | Yes (non-street) | Visible |
| `address.city`, `brand`, `item.name`, `cod_amount`, `reason_code` | Operational | Plaintext | Yes (non-identifying) | Yes | Visible |
| `tms_api_key` | Secret Credential | AES-256-GCM (`ciphertext`, `iv`, `authTag`, `keyVersion`) | **Never** | **Never** | **Never** |

### Pre-LLM Redaction Flow (`src/modules/security/pii-redactor.ts`)
1. Regex + structured scrubbers replace:
   - 10–13 digit phone numbers (including `+91`, spaces, hyphens) → `[PHONE]`
   - Email addresses → `[EMAIL]`
   - Known `customer.name` tokens → `[CUSTOMER_NAME]`
   - Known `address.line1` / `landmark` tokens → `[ADDRESS]`
   - Address-like house/flat/plot/sector clauses → parsed **locally** into structured slots first, then masked to `[ADDRESS_CANDIDATE]` before any LLM intent call.
   - 5- or 6-digit numbers in address messages → extracted locally into `candidatePincode` for deterministic regex + `GET /v1/pincodes/{pin}` validation.
2. **Fail-closed check:** A post-redaction assertion verifies zero raw phone digits (`\b\d{10}\b`) or stored `customer.name` substrings remain in the outbound LLM payload; if the check trips, the LLM call is blocked and falls back to deterministic template handling.
3. **Zero provider retention (config):** Configure LLM client requests with zero-data-retention/no-training headers where supported by the chosen provider.

---

## 3. Credential Encryption at Rest (AES-256-GCM)

- **Key source:** `CREDENTIAL_ENCRYPTION_KEY` (32-byte base64 secret from environment; validated strictly by Zod at startup).
- **Separate HMAC pepper:** `PII_HASH_PEPPER` for `customerPhoneHash` (enables opt-out lookup without reversible hashing).
- **Envelope format:**
  - `ciphertext` (base64)
  - `iv` (12-byte random nonce per encryption, base64)
  - `authTag` (16-byte GCM tag, base64)
  - `keyVersion` (`Int`, supports future key rotation)
- **Decryption boundary:** Only inside server-side `TmsClient` / `eval` service execution in volatile memory. Never serialized into JSON responses, Prisma error traces, or React Server Component props.
- **Prisma safety:** Use explicit `select` DTOs everywhere on Ops API routes so `*Enc` and `tmsApiKey*` columns are never accidentally returned to the frontend.

---

## 4. Redacted Structured Logging

- Use a central logger wrapper (`src/modules/security/logger.ts`) that strips keys matching `/phone|mobile|name|address|line1|landmark|authorization|api.?key|secret|token|cipher|cookie|email/i` and runs the phone/secret regex scrubber over error messages.
- Log correlation IDs (`conversationId`, `ndrEventId`, `tmsOperationId`, `idempotencyKey`, `httpStatus`, `attemptCount`, `latencyMs`) — never raw message bodies or TMS request/response payloads containing PII.

---

## 5. Endpoint & Operational Controls

### Evaluation Endpoints (`ENABLE_EVAL_ENDPOINTS`)
- **Feature-flagged:** When `ENABLE_EVAL_ENDPOINTS !== "true"`, both `/api/eval/conversations` and `/api/eval/conversations/[id]/messages` return `404 Not Found`.
- **Input validation:** Strict Zod schemas reject unexpected fields, oversized `text`, or empty `awb`/`tms_api_key`.
- **Rate / Abuse protection:** Per-conversation lock prevents concurrent message races; bounded body sizes.
- **Key isolation:** Each evaluation conversation binds to its own encrypted `tms_api_key` so tenant A can never invoke TMS actions with tenant B's key.

### Ops Desk Endpoints
- Protected by ops session authentication (no unauthenticated public access to conversations or shipment data).
- Audit log (`ShipmentTimelineEvent` + `HumanHandoff`) records **who** took over, released, or manually retried an operation.

### `STOP` & Opt-Out Enforcement
- Double defense:
  1. **External:** `POST /v1/shipments/{awb}/opt-out` with `Idempotency-Key`.
  2. **Internal:** `OptOut` table indexed on `(customerPhoneHash, awb)` checked before **every** outbound message, reminder job, and new conversation creation.
- Any pending `SEND_NO_REPLY_REMINDER` / `ESCALATE_NO_REPLY` jobs are immediately marked `CANCELLED` on opt-out.

### Human Takeover Lockout
- When `humanTakeoverActive == true`:
  - Incoming customer messages are stored and shown to the desk agent.
  - The orchestrator **returns immediately** without invoking the LLM, policy auto-reply, reminder scheduler, or TMS write adapter.
  - Only an explicit ops action (`Release to AI`) clears `humanTakeoverActive` (and updates `HumanHandoff.status = RELEASED_TO_AI`).

### Dataset Hygiene
- `PILOT_DATA_DIR` points to `C:\Users\arnav\Downloads\1797841775583-dellivery_pack_v1.1\` (local dev/eval only).
- Raw `.jsonl` files are never placed in `public/`, never bundled by Next.js, and excluded via `.gitignore` patterns (`pilot-pack/`, `*.jsonl`) to prevent accidental commit or OneDrive sync.
