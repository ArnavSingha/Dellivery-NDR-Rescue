# Dellivery NDR Rescue — Reconnaissance Report

## 1. Workspace & Dataset Location Findings

> **Important discrepancy:** The requested workspace `C:\Users\arnav\OneDrive\Desktop\Assingments\TMS_` was **empty** when reconnaissance began. No `./pilot-pack/` directory or application source files exist inside `TMS_` yet.

The extracted pilot pack (`v1.1`) was located at:
- **Extracted folder:** `C:\Users\arnav\Downloads\1797841775583-dellivery_pack_v1.1\`
- **Original archive:** `C:\Users\arnav\Downloads\1797841775583-dellivery_pack_v1.1.zip` (105,685 bytes)

Per the non-negotiable rule, **no source dataset files were modified, moved, or copied**.

## 2. File Inventory (Pilot Pack v1.1)

| File | Format | Size (bytes) | Records / Lines | Role |
|---|---|---:|---:|---|
| `README.md` | Markdown | 747 | 8 lines | Pack overview, file index, and sandbox instructions |
| `client_brief.md` | Markdown | 1,542 | 22 lines | Business problem, pilot scope, constraints, 4-week KPIs |
| `kickoff_transcript.md` | Markdown | 2,335 | 31 lines | Auto-generated kick-off call notes (Ritu, Karan, Fatima) |
| `ndr_events.jsonl` | JSONL | 932,981 | 2,000 rows (0 malformed) | Seeded NDR events matching TMS sandbox shape |
| `sample_conversations.jsonl` | JSONL | 95,425 | 300 rows (0 malformed) | Evaluation harness conversations with gold outcomes |

### Directory Structure

```text
1797841775583-dellivery_pack_v1.1/
├── README.md
├── client_brief.md
├── kickoff_transcript.md
├── ndr_events.jsonl
└── sample_conversations.jsonl
```

Workspace before this reconnaissance pass:

```text
TMS_/
└── (empty)
```

## 3. Stakeholders & Roles (from Brief & Kick-off Call)

| Person | Role | Key Priorities Stated |
|---|---|---|
| **Ritu Malhotra** | Head of Last-Mile Operations | Reach NDRs within 30 min; cut RTO from 31% to <24%; no discounts; Friday desk visibility + cost/rescued shipment (< INR 10) |
| **Karan** | TMS Engineer | Poll paginated NDR feed (50/page) even if webhook is registered; respect 30 req/min limit; retry 5xx; **always send `Idempotency-Key`** on writes; validate pincode before address write; call opt-out on STOP |
| **Fatima** | NDR Desk Lead | Support English, Hindi (Devanagari), Hinglish (Roman), Tamil; collect house number + landmark + pincode for address fixes; end abusive chats politely; one reminder on no-reply then escalate to ops; no customer phone/address to third-party AI |

## 4. Business Requirements & Constraints

### Core Pilot Goals
1. Reach every NDR customer within **30 minutes** of the failed delivery attempt, on chat, in their preferred/detected language.
2. Resolve fixable NDRs:
   - Reschedule delivery (`reattempt`: date + slot)
   - Fix address (`address_update`: house number/line1, landmark, city, serviceable pincode)
   - Switch payment mode (`prepaid`: COD → prepaid; TMS sends payment link)
   - Process legitimate refusal/return (`rto`: mark return-to-origin after confirmation)
3. Write validated outcomes back to the mock TMS reliably (so the courier app reflects the decision on the next run).
4. Provide an ops desk view where the 40-person Gurugram desk can inspect **every** conversation and **take over** any conversation.
5. Track **rescued shipments** and **cost per rescued shipment** (target: **≤ INR 10** per rescued shipment).

### Hard Operational, Legal & Brand Constraints
- **No double-booked re-attempts:** Couriers are penalized. Always send an `Idempotency-Key` header on writes; never retry a write with a new key.
- **Re-attempt scheduling window:** Today through **3 days ahead (IST)**; **no Sundays**; allowed slots: `morning`, `afternoon`, `evening`.
- **Pincode serviceability check:** Validate pincode via `GET /v1/pincodes/{pincode}` before calling `POST /v1/shipments/{awb}/address`.
- **No customer PII in third-party AI logs:** Never send customer phone numbers, full names, or raw street addresses to external LLM prompts or logs.
- **STOP / Opt-out compliance:** When a customer opts out, confirm opt-out **once**, call `POST /v1/shipments/{awb}/opt-out`, and **never message them again**.
- **No unauthorized promises:** Never promise **refunds, discounts, or free delivery**. (Previously, a desk agent promised 10% off and the brand billed Dellivery.)
- **Anti-spam rule:** On silent/non-responsive customers, send **one reminder**, then hand off to the ops team.
- **Abuse handling:** Do not argue. Close politely, offer ops contact, perform **no TMS write-back**.
- **Off-topic handling:** Steer back to the delivery.
- **No duplicate active conversations** per AWB.
- **Do not break the sandbox:** Respect 30 req/min rate limit (`429` + `Retry-After`) and retry transient `5xx` errors safely.

## 5. Measurable Success Metrics

| Metric | Baseline (Current) | Target | Source |
|---|---:|---:|---|
| COD first-attempt failure rate (NDR) | ~18% | Tracked context | `client_brief.md` |
| Desk customer reach rate | ~35% (phone + spreadsheet) | Near 100% within 30 min | `client_brief.md` |
| Cost per RTO (two-way freight) | INR 150–200 | Avoided on rescued shipments | `client_brief.md` |
| RTO rate (pilot brands, 4 weeks) | 31% | **< 24%** | `client_brief.md` |
| Re-attempt success rate (4 weeks) | — | **> 70%** | `client_brief.md` |
| Median time to resolve | — | **< 2 hours** | `client_brief.md` |
| Cost per rescued shipment | — | **≤ INR 10** (finance threshold) | `kickoff_transcript.md` |

## 6. Contradictions & Subtle Tensions in Kick-off Notes

1. **Webhook vs. Polling:**
   - The TMS exposes `POST /v1/webhooks` for `ndr.created`, yet Karan explicitly warns that webhooks **drop events sometimes**, so the system **must poll `GET /v1/ndr` anyway** (and deduplicate by `ndr_id`/`awb`).
2. **"STOP" Legal Rule vs. Abusive Language:**
   - Karan states "If someone says STOP, call opt-out and never message again."
   - However, in `sample_conversations.jsonl`, abusive English turns like *"stop wasting my time"* are labeled `close_politely` (**no write-back**), NOT `opt_out`. Naive substring matching on `"stop"` would falsely trigger `opt_out`.
3. **Never Ordered / Refusal vs. "Don't Fight":**
   - Ritu says: *"Sometimes it's true, sometimes the brother ordered it. If they insist, we mark RTO. Don't fight."*
   - This implies an ambiguous confirmation step (don't immediately cancel on the first refusal—confirm once, and if they confirm, call `/rto`).
4. **Hinglish Expectation vs. TMS Data:**
   - Fatima says half of northern customers reply in Hinglish (Roman script), yet `customer.preferred_language` in `ndr_events.jsonl` **never** contains `"hinglish"` — only `"hi"`, `"en"`, `"ta"`, or `null` (30.65% missing!). Language detection must be dynamic from customer turns, not solely trusted from `preferred_language`.
5. **30-Minute SLA vs. Rate Limit (30 req/min):**
   - A fresh sandbox tenant seeds 2,000 NDR events. At 50 per page, ingesting all 2,000 takes 40 `GET /v1/ndr` calls—which exceeds the 30 req/min limit for a single minute. Even before outreach, ingestion must be paced and resilient to `429`.
6. **COD Not Ready & Payment Link:**
   - Ritu says *"The TMS sends the payment link."* However, the TMS API docs only specify `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}` — there is no payment-link URL generation endpoint or webhook confirming payment completion.
7. **One Reminder vs. Never Message Again:**
   - Precedence must be strictly enforced: `opt_out` always overrides reminder timers. A customer who says `STOP` after the initial outreach must **never** receive a reminder or follow-up.
8. **PII Prohibition vs. Address Update Feature:**
   - Legal bans customer phone numbers and addresses in third-party AI logs, yet `ADDRESS_ISSUE` rescue requires collecting `line1`, `landmark`, and `pincode` in natural language. Address extraction/validation must use local PII redaction/tokenization or deterministic parsing before any LLM call, and store raw PII only in the protected operational database.

## 7. Next Step

Await user approval and confirmation on whether to copy `1797841775583-dellivery_pack_v1.1` into `TMS_/pilot-pack/` before creating the architecture and implementing the application.
