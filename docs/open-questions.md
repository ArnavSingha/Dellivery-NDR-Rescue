# Open Questions & Assumptions Requiring Validation

## 1. Workspace & Environment
1. **Pilot pack location:** `C:\Users\arnav\OneDrive\Desktop\Assingments\TMS_` is currently empty; the extracted pack lives in `C:\Users\arnav\Downloads\1797841775583-dellivery_pack_v1.1`. Should we copy it (read-only) into `./pilot-pack/` inside `TMS_`?
2. **Existing repo / evaluation endpoints:** The prompt references *"preserving the exact automated evaluation endpoints"*, but no existing app code or evaluation-endpoint spec exists inside `TMS_` yet. Are there specific evaluation endpoint paths/contracts (e.g., `/eval`, `/webhook`, `/chat`, `/health`) that will be provided or expected?
3. **Tech stack preference:** No starter repo exists yet. Confirm preferred stack (e.g., Python/FastAPI vs. Node/TypeScript, PostgreSQL vs. SQLite for local dev, frontend framework for ops desk).

## 2. TMS Sandbox Contract Gaps (Unverified Until Key Provisioned)
4. **Exact JSON response schemas** for `GET /v1/ndr`, `GET /v1/shipments/{awb}`, `GET /v1/pincodes/{pincode}`, and all 5 write endpoints (no OpenAPI spec is served at `/`).
5. **Idempotent replay status code & TTL:** Does replaying an `Idempotency-Key` return `200`/`201` with the cached result, or `409`? How long are keys retained?
6. **Webhook security & payload format:** Does `POST /v1/webhooks` support HMAC signing secrets or bearer verification? What is the exact JSON shape of `ndr.created`?
7. **Pincode → City authority:** On `POST /v1/shipments/{awb}/address`, should `city` come from the `GET /v1/pincodes/{pincode}` response or from the customer/existing NDR record?
8. **Prepaid payment link lifecycle:** Ritu says *"The TMS sends the payment link"*, but the API only documents `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}`. Is there a callback/status when the customer actually pays, or is the TMS write itself the terminal rescue outcome?
9. **Opt-out scope:** Is `POST /v1/shipments/{awb}/opt-out` scoped only to that AWB or globally to the customer's phone number? (Our internal suppression list should safely suppress by **both** phone hash and AWB until clarified.)

## 3. Business Rule Ambiguities
10. **Cost per rescued shipment (≤ INR 10):** Which cost components count toward the INR 10 ceiling—LLM token cost + WhatsApp/SMS message template cost + infra? Should we build a live per-shipment cost ledger?
11. **Reminder timing for `no_reply`:** How many minutes/hours after outreach should the **single** reminder fire, and how long after the reminder should an unanswered conversation move to the ops queue (given the 30-min reach SLA and < 2-hour median resolution target)?
12. **Quiet hours / IST delivery outreach window:** Seeded `attempted_at` timestamps span all 24 IST hours and include Sundays. Should outbound messages obey quiet hours (e.g., 8 AM–9 PM IST), and what happens to NDRs arriving on Sunday?
13. **Multiple NDRs for the same AWB (live scenario):** While `ndr_events.jsonl` has 2,000 unique AWBs, in production an AWB with `attempt_no=1` can fail again (`attempt_no=2`). What should happen when a new NDR arrives for an AWB that already has an active/closed conversation?
14. **Same-day (`day_offset=0`) slot cutoff:** For `reattempt` on today's date (IST), what are the exact cutoff hours for `morning`, `afternoon`, and `evening` slots? (Seeded sample conversations only use `day_offset` 1 and 2, but runtime rules allow `0` to `3`.)
15. **Abuse escalation vs. silence (`close_politely`):** Confirm whether `close_politely` should automatically block further automated messages for that shipment (or permanently), and provide the exact approved ops contact text to share when closing politely.
16. **Unauthorized discount/refund escalation (`no_promise`):** After declining a discount/refund and offering re-attempt or return, if the customer still insists, does it escalate to human ops or convert to `rto`?
17. **Language detection fallback:** When `customer.preferred_language` is `null` (613/2,000 = 30.65%), should initial outreach default to English + city language hint (e.g., `ta` for Chennai/Coimbatore, `hi`/bilingual for Delhi/Lucknow/Patna/Jaipur/Mumbai, `en` for Bengaluru/Hyderabad/Pune)?
18. **Customer PII definition for Legal:** Confirm whether `pincode`, `city`, `brand`, and item `name` are permitted in LLM prompts, while `customer.name`, `customer.phone`, and `address.line1` / `landmark` are strictly redacted.
19. **Human takeover SLA & locking:** When a Gurugram desk agent takes over a conversation, should the agent's manual reply lock the bot out permanently for that conversation unless explicitly released back to AI?
