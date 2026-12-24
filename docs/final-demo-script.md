# Dellivery NDR Rescue — Final Technical Demonstration Script

## 11-Step Live Walkthrough (~5 Minutes)

1. **Incoming NDR Event:** Show a seeded `CUSTOMER_NOT_REACHABLE` NDR with `preferred_language: null` (30.65% of the real 2,000-NDR pack lacks preferred language).
2. **Launch Customer Chat (`/chat`):** Open the mobile-first WhatsApp-style UI — note zero TMS/Ops credentials exist in browser JavaScript (HttpOnly signed session cookie only).
3. **Multilingual Outreach:** System sends initial greeting in English (**never** guessing language from city or pincode).
4. **Indirect Hinglish Instruction:** Type `"Kal shaam bhej do please"` (or `"I am in office till 6pm, come after that tomorrow"`).
5. **Structured Extraction:** Language dynamically switches to `hinglish`, intent extracts `PROVIDE_REATTEMPT`, date resolves relative to current `Asia/Kolkata` wall clock (`today..+3`, no Sundays, same-day cutoff fail-safe).
6. **Validation:** Deterministic validator confirms non-Sunday date & valid slot. For `ADDRESS_ISSUE`, show 5-digit pincode rejection and `GET /v1/pincodes/{pin}` check.
7. **Explicit Confirmation Gate:** Bot summarizes the proposed action and asks for confirmation (`AWAITING_CONFIRMATION`) — **zero TMS write occurs before confirmation**.
8. **Idempotent TMS Write-Back:** Reply `"Haan sahi hai"` → `CustomerConsent` persisted → `TmsOperation` persisted with deterministic `Idempotency-Key` **before** HTTP POST → verified `2xx` → `"Confirmed!"` reply sent.
9. **Ops Dashboard Update (`/ops`):** Show KPI cards (explicitly distinguishing synced rescue actions from physical delivery), reason/language charts, and shipment inbox filtering.
10. **Human Takeover (`/ops/conversations/[id]`):** Click **Take Over** → locks autonomous actions, cancels pending reminders, appends timeline event. Attempt **Release to AI** while an unresolved op exists → blocked safely!
11. **Lost-Response Recovery Explanation:** Explain `UNKNOWN` → `GET /v1/shipments/{awb}` against live-verified fields (`REATTEMPT_SCHEDULED`, `PREPAID_PENDING`, `RTO_CONFIRMED`, `opted_out: true`, `address.pincode`) → `SUCCEEDED` with zero duplicates or `NEEDS_REVIEW` + `HumanHandoff`.

---

## 9 Stakeholder Q&A Answers

1. **Wrong reschedule?** Prevented by two gates: IST date/Sunday/slot validation **and** mandatory explicit customer confirmation (`209/209` write samples verified).
2. **Lost TMS response?** Write enters `UNKNOWN` (never blindly re-POSTs, never tells the customer `"Confirmed!"`), reconciles via `GET /v1/shipments/{awb}`, and moves to `NEEDS_REVIEW` if inconclusive.
3. **Duplicate operations?** Prevented by DB unique `(conversationId, intentKey)`, deterministic `Idempotency-Key` reused across every retry, and PostgreSQL `FOR UPDATE SKIP LOCKED` with explicit `AT TIME ZONE 'UTC'` lease checks.
4. **Language detection?** `preferred_language` is only an initial hint (`null` → English, never city-based). Every inbound turn detects `en`, `hi`, `hinglish`, or `ta` dynamically via Unicode scripts + Hinglish lexicon (plus optional masked LLM).
5. **Customer abuse vs. STOP?** Exact standalone `"STOP"` / explicit opt-out phrases call `/opt-out` and suppress all future messages across AWBs. Abusive turns containing `"stop"` (`"useless idiots, stop wasting my time"`) close politely with **zero** TMS write-back.
6. **Refund/discount promises?** Hard-blocked by `BrandConfiguration` (`allowDiscounts = false`, `allowRefundPromises = false`) and deterministic `no_promise` guard across all 4 languages.
7. **Human handoff?** Triggered on abuse, repeated discount insistence, customer request, silent customer after 1 reminder, or `NEEDS_REVIEW` TMS failure. Locks out autonomous replies and cancels reminders immediately.
8. **Cost per rescue?** Deterministic-first pipeline handles common turns via templates (zero LLM cost); compact OpenAI-compatible LLM runs only on ambiguous turns after fail-closed PII redaction. Expected scenario projects **₹6.06/rescue** (under ₹10 target).
9. **Week-one operational metrics?** Contact reach rate within 30 min, response rate by language, synced rescue actions by reason, median time-to-resolve (`< 2h` target), `NEEDS_REVIEW` backlog, false opt-out audits, and measured INR cost per rescued shipment.
