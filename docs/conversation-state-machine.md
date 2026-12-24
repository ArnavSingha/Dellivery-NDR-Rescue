# Dellivery NDR Rescue — Conversation State Machine

## 1. Core States (11 States)

Every conversation tracks exactly one `ConversationStatus`:

1. `INITIATED` — Conversation record created; greeting not yet sent.
2. `WAITING_FOR_CUSTOMER` — Initial outreach (or single reminder / redirect reply) sent; waiting for reply.
3. `COLLECTING_DETAILS` — Customer engaged, but required fields are incomplete (e.g., missing slot, date, house number, landmark, or pincode).
4. `VALIDATING_DETAILS` — Running deterministic validators (IST date window, non-Sunday, slot enum, 6-digit pincode format + `GET /v1/pincodes/{pincode}`).
5. `AWAITING_CONFIRMATION` — Validated proposed action summarized in the customer's language; awaiting **explicit** confirmation (`Yes, correct` / `हाँ, सही है` / `Haan sahi hai` / `ஆம், சரி`).
6. `WRITE_PENDING` — `TmsOperation` persisted with deterministic `Idempotency-Key`; executing/awaiting verified TMS response.
7. `RESOLVED` — Terminal success: TMS verified `reattempt`, `address_update`, or `prepaid` write.
8. `RTO_CONFIRMED` — Terminal return: TMS verified `rto` write after explicit customer confirmation.
9. `OPTED_OUT` — Terminal legal suppression: genuine `STOP` confirmed once; `POST .../opt-out` verified; **zero future messages allowed**.
10. `HUMAN_HANDOFF` — Active escalation to Gurugram ops desk; **autonomous actions suspended**.
11. `CLOSED` — Terminal close with **no TMS write-back** (e.g., `close_politely` after abuse).

```mermaid
stateDiagram-v2
    [*] --> INITIATED
    INITIATED --> WAITING_FOR_CUSTOMER: send_greeting
    INITIATED --> OPTED_OUT: pre_existing_opt_out

    WAITING_FOR_CUSTOMER --> OPTED_OUT: explicit_stop_intent
    WAITING_FOR_CUSTOMER --> CLOSED: abuse_close_politely (no write)
    WAITING_FOR_CUSTOMER --> HUMAN_HANDOFF: human_takeover / max_no_reply / max_no_promise
    WAITING_FOR_CUSTOMER --> WAITING_FOR_CUSTOMER: off_topic_redirect / single_reminder / no_promise_reply
    WAITING_FOR_CUSTOMER --> COLLECTING_DETAILS: partial_details_provided
    WAITING_FOR_CUSTOMER --> VALIDATING_DETAILS: candidate_action_extracted
    WAITING_FOR_CUSTOMER --> AWAITING_CONFIRMATION: rto_or_prepaid_requested

    COLLECTING_DETAILS --> VALIDATING_DETAILS: details_supplied
    COLLECTING_DETAILS --> OPTED_OUT: explicit_stop_intent
    COLLECTING_DETAILS --> CLOSED: abuse_close_politely
    COLLECTING_DETAILS --> HUMAN_HANDOFF: human_takeover / invalid_pincode_exhausted

    VALIDATING_DETAILS --> COLLECTING_DETAILS: invalid_pincode_or_date_or_sunday
    VALIDATING_DETAILS --> AWAITING_CONFIRMATION: validation_passed

    AWAITING_CONFIRMATION --> WRITE_PENDING: explicit_confirmation
    AWAITING_CONFIRMATION --> COLLECTING_DETAILS: customer_requests_change
    AWAITING_CONFIRMATION --> WAITING_FOR_CUSTOMER: ambiguous_reply (re-ask, never infer)
    AWAITING_CONFIRMATION --> OPTED_OUT: explicit_stop_intent
    AWAITING_CONFIRMATION --> CLOSED: abuse_close_politely
    AWAITING_CONFIRMATION --> HUMAN_HANDOFF: human_takeover

    WRITE_PENDING --> RESOLVED: tms_2xx_verified (reattempt/address/prepaid)
    WRITE_PENDING --> RTO_CONFIRMED: tms_2xx_verified (rto)
    WRITE_PENDING --> OPTED_OUT: tms_2xx_verified (opt_out)
    WRITE_PENDING --> HUMAN_HANDOFF: permanent_fail_or_ambiguous_timeout

    HUMAN_HANDOFF --> WAITING_FOR_CUSTOMER: ops_release_to_ai
    HUMAN_HANDOFF --> RESOLVED: ops_resolved
    HUMAN_HANDOFF --> CLOSED: ops_closed

    RESOLVED --> [*]
    RTO_CONFIRMED --> [*]
    OPTED_OUT --> [*]
    CLOSED --> [*]
```

---

## 2. Global Priority Guards (Evaluated Before Reason-Specific Routing)

On every inbound customer message (unless `humanTakeoverActive == true`, which immediately suspends automation):

| Priority | Guard | Behavior | TMS Write? |
|---:|---|---|---|
| 1 | **Human Takeover Lock** | Persist message; **do not** run LLM, policy replies, timers, or TMS writes. | Never |
| 2 | **Already `OPTED_OUT`** | Persist message; send nothing. | Never |
| 3 | **Genuine `STOP` / Opt-Out** | Execute `WRITE_PENDING` → `POST /v1/shipments/{awb}/opt-out`; record `OptOut` (phoneHash + awb); send **one** confirmation; transition to `OPTED_OUT`; cancel pending reminders. | Yes (`opt_out`, immediate) |
| 4 | **Abuse / Hostility (`close_politely`)** | Do **not** argue. Do **not** trigger `/opt-out` even if `"stop"` appears in an abusive phrase. Send polite closing with ops contact; transition to `CLOSED`; open audit `HumanHandoff`. | **Never** |
| 5 | **Discount / Refund / Free Delivery (`no_promise`)** | Refuse unauthorized promises deterministically. Offer allowed alternatives: reschedule (`reattempt`) or return (`rto`). Track `noPromiseStrikeCount`; if customer insists, escalate to `HUMAN_HANDOFF`. | Never (unless customer later confirms reattempt/rto) |
| 6 | **Off-Topic Query (`redirect`)** | Politely steer back to resolving the failed delivery in the customer's language. Keep in `WAITING_FOR_CUSTOMER`. | Never |
| 7 | **Explicit Human Request** | Open `HumanHandoff`; suspend autonomous replies; transition to `HUMAN_HANDOFF`. | Never |

### Critical Distinction: `STOP` (Opt-Out) vs. Abuse Containing `"stop"`
Evidence from `sample_conversations.jsonl`:
- **True `opt_out` (15/300):**
  - Exact `"STOP"` (14/15 across `en`, `hi`, `hinglish`, `ta`)
  - Explicit messaging-stop phrase: `"stop bhejna band karo"` (1/15, `hinglish`)
- **False-positive trap (`close_politely`, 20/300):**
  - `"You people are useless idiots, stop wasting my time"` (4/20, `en`) — contains `"stop"`!
  - `"तुम लोग बेकार हो, परेशान मत करो।"` (`hi`), `"Pagal ho kya, baar baar message kyun"` (`hinglish`), `"நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்."` (`ta`).

**Classification rule (deterministic first, masked LLM tie-breaker):**
1. Standalone normalized `"stop"` / `"unsubscribe"` or explicit opt-out verb targeting messages (`"stop messaging"`, `"stop bhejna band karo"`, `"message mat bhejo"`, `"msg band karo"`) **without** abuse/insult markers → `OPT_OUT`.
2. Presence of profanity, insult, or hostility markers (`"useless idiots"`, `"worst company"`, `"go to hell"`, `"bekaar"`, `"pagal"`, `"dimaag mat khao"`, `"बेक़ार/बेकार"`, `"பயனற்றவர்கள்"`) **without** a standalone exact `"STOP"` command → `CLOSE_POLITELY` (**no write-back**, never `/opt-out`).
3. Ambiguous expressions → ask once in customer's language to clarify, or escalate to ops. **Never guess `opt_out` or `rto`.**

---

## 3. Multilingual Support & Dynamic Switching

- **Supported languages:** `en` (English), `hi` (Hindi / Devanagari), `hinglish` (Roman-script Hindi/English mix), `ta` (Tamil).
- **Initial greeting selection:**
  - `613/2,000 (30.65%)` NDR events have `customer.preferred_language = null`.
  - `"hinglish"` **never** appears in `ndr_events.jsonl`.
  - Rule: If `preferred_language` ∈ `{en, hi, ta}`, use it for the initial greeting. If `null`, default to **English** (never infer language from `address.city`, since e.g. Pune and Mumbai contain `en`, `hi`, and `hinglish` speakers).
- **Dynamic switching per turn:** Detect language from each inbound customer turn using script + lexical markers:
  - Tamil Unicode range (`\u0B80–\u0BFF`) → `ta`
  - Devanagari Unicode range (`\u0900–\u097F`) → `hi`
  - Roman-script Hindi markers (`haan`, `kal`, `bhejo`, `karo`, `nahi`, `chahiye`, `mera`, `pata`, `subah`, `shaam`, `do`, `toh`, `le lunga`, `sahi hai`) → `hinglish`
  - Otherwise English → `en`
  - Increment `languageSwitchedCount` when the detected turn language changes. All subsequent replies mirror the customer's current turn language.

---

## 4. Distinct Workflows for All 5 NDR Reason Codes

> **Runtime rule:** Gold labels in `sample_conversations.jsonl` are **strictly eval-only** and are never accessed by runtime code.

### 4.1 `CUSTOMER_NOT_REACHABLE` (757/2,000 NDRs; 37.85%)
- **Goal:** Confirm customer availability and schedule `reattempt`.
- **Collect:** Preferred date (`today` to `+3` days IST, **no Sunday**) + slot (`morning | afternoon | evening`).
- **Validate:** Deterministic IST date & Sunday check + slot enum.
- **Confirm:** Summarize exact date + slot → require explicit confirmation (`AWAITING_CONFIRMATION`).
- **Execute:** `POST /v1/shipments/{awb}/reattempt` → `RESOLVED`.
- **Edge branches observed:** `no_reply` (1 reminder → `HUMAN_HANDOFF`), `opt_out`, `close_politely`, `redirect`.

### 4.2 `ADDRESS_ISSUE` (462/2,000 NDRs; 23.10%)
- **Goal:** Collect complete, serviceable delivery address and update TMS.
- **Collect:** `line1` (house/flat + street/area), `landmark`, and 6-digit `pincode` (`city` optional / verified against TMS pincode lookup).
- **Validate (`VALIDATING_DETAILS`):**
  1. Regex check: pincode must be **exactly 6 numeric digits** (`/^\d{6}$/`). Reject 5-digit or malformed pincodes immediately (addresses the **11/55** `must_reject_pincode` cases without wasting a TMS call!).
  2. Call `GET /v1/pincodes/{pincode}` to verify serviceability.
  3. If invalid or unserviceable, increment `invalidPincodeAttempts`, return to `COLLECTING_DETAILS`, and politely ask for a valid 6-digit serviceable pincode in the customer's language. (Cap retries, e.g. 3 attempts → `HUMAN_HANDOFF`.)
- **Confirm:** Summarize corrected address summary (respecting minimal PII exposure) → `AWAITING_CONFIRMATION`.
- **Execute:** `POST /v1/shipments/{awb}/address` → `RESOLVED`.

### 4.3 `FUTURE_DELIVERY_REQUESTED` (270/2,000 NDRs; 13.50%)
- **Goal:** Reschedule delivery to customer's requested future date & slot.
- **Collect:** Target date + slot (`morning | afternoon | evening`).
- **Validate:** Current `Asia/Kolkata` date window: `0 ≤ day_offset ≤ 3` and **not Sunday IST**. If customer requests Sunday or `> +3` days, explain constraint and offer nearest valid slots.
- **Confirm:** Summarize date + slot → `AWAITING_CONFIRMATION`.
- **Execute:** `POST /v1/shipments/{awb}/reattempt` → `RESOLVED`.

### 4.4 `CUSTOMER_REFUSED` (266/2,000 NDRs; 13.30%)
- **Goal:** Determine whether customer truly wants to cancel/return (`rto`) without fighting, or is making a discount/refund demand (`no_promise`) or expressing abuse (`close_politely`).
- **Special handling:** `"I never ordered this"` / `"Don't want it anymore"` → **never** write `/rto` immediately on turn 1; ask for explicit confirmation once (`AWAITING_CONFIRMATION`).
- **If customer confirms:** Record `CustomerConsent(RTO_CONFIRMATION, granted=true)` → `POST /v1/shipments/{awb}/rto` with non-PII reason → `RTO_CONFIRMED`.
- **If customer demands discount/refund:** Apply `no_promise` guard (offer re-attempt or return, never discount/refund).
- **If customer is abusive:** Apply `close_politely` (**no write-back**).

### 4.5 `COD_NOT_READY` (245/2,000 NDRs; 12.25%)
- **Goal:** Offer switch from COD to prepaid (or reschedule COD if customer prefers cash on another valid slot).
- **If prepaid chosen:** Summarize switch (`COD → Prepaid`, note that TMS handles the payment link; do **not** offer any discount) → `AWAITING_CONFIRMATION`.
- **If customer confirms:** `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}` → `RESOLVED`.
- **If customer demands discount/refund:** Apply `no_promise` guard.

---

## 5. Explicit Confirmation Rule (209/209 Write-Action Guarantee)

- **Strict invariant:** Every `reattempt`, `address_update`, `prepaid`, and `rto` write requires a persisted `CustomerConsent` row linked to an **explicitly affirmative** customer turn in `AWAITING_CONFIRMATION`.
- **Accepted explicit confirmations (normalized):**
  - `en`: `"yes"`, `"yes, correct"`, `"correct"`, `"confirm"`, `"confirmed"`, `"ok go ahead"`
  - `hi`: `"हाँ"`, `"हाँ, सही है"`, `"सही है"`, `"ठीक है"`
  - `hinglish`: `"haan"`, `"haan sahi hai"`, `"sahi hai"`, `"theek hai"`, `"confirm karo"`
  - `ta`: `"ஆம்"`, `"ஆம், சரி"`, `"சரி"`, `"உறுதி"`
- **Ambiguous replies** (`"maybe"`, `"hmm"`, `"not sure"`, `"check later"`, off-topic, or unrelated text) **never** trigger a TMS write. Re-prompt once clearly in `AWAITING_CONFIRMATION`; escalate if unresolved.

---

## 6. No-Reply Timer Flow

- On `WAITING_FOR_CUSTOMER` with no customer reply after `reminderDelayMinutes` (configurable via `BrandConfiguration`, default 30 min):
  - Check `conversation.state != OPTED_OUT`, `humanTakeoverActive == false`, and `reminderSentCount == 0`.
  - Send **exactly one** reminder; set `reminderSentCount = 1` (also guarded by DB `CHECK (reminderSentCount <= 1)`).
  - Schedule `ESCALATE_NO_REPLY` after `escalationDelayMinutes` (default 60 min).
- If still no reply: transition to `HUMAN_HANDOFF` (`NO_REPLY_ESCALATED`), **no TMS write-back**.
