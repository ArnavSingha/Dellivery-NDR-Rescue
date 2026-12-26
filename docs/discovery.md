# Dellivery NDR Rescue — Discovery Memo (M1)

**Prepared for:** Ritu Malhotra (Head of Last-Mile Operations), Karan (TMS Engineering), Fatima (NDR Desk Lead)

## 1. Business Context & Problem
*(Source: Client brief & kick-off transcript)*
- **~18%** of COD shipments fail on the first delivery attempt (an NDR).
- Dellivery's **40-person Gurugram NDR desk** calls customers manually from a spreadsheet, reaching only **~35%** of them—typically after the courier has already initiated return-to-origin (RTO).
- Each RTO costs pilot brands **₹150–₹200** in two-way freight. Pilot-brand RTO rate sits at **31%**, causing brand churn.

## 2. Stakeholders & Users
- **Ritu Malhotra (Ops Head):** Pilot ROI, <24% RTO rate, no unauthorized discounts, ≤₹10/rescued shipment cost visibility.
- **Karan (TMS Engineer):** Protect legacy TMS (30 req/min, flaky `5xx`, unreliable webhooks), mandatory `Idempotency-Key`, pincode check before address writes, legal `STOP` compliance.
- **Fatima (NDR Desk Lead):** Multilingual outreach (English, Hindi, Hinglish, Tamil), house number + landmark + pincode capture, polite abuse closure, 1-reminder cap, zero PII in third-party AI logs.
- **End Customers:** COD shoppers across 10 Indian cities needing fast, low-friction resolution.

## 3. Existing Manual Process
1. Failed attempt logged in TMS → exported manually to spreadsheet.
2. Desk agent dials customer (often hours/days later; ~35% reach).
3. Agent records decision manually → delayed/error-prone re-entry into TMS.
4. Past incidents: duplicate courier reschedules after retries (courier penalties) and a 10% unauthorized discount promised by an agent (brand billed Dellivery).

## 4. Failure Reasons & Baseline Data
*(Source: Dataset-derived from 2,000 rows in `ndr_events.jsonl` — 0 malformed rows)*

| `reason_code` | Count | Share | Attempt 1 / Attempt 2 |
|---|---:|---:|---:|
| `CUSTOMER_NOT_REACHABLE` | 757 | 37.85% | 361 / 396 |
| `ADDRESS_ISSUE` | 462 | 23.10% | 240 / 222 |
| `FUTURE_DELIVERY_REQUESTED` | 270 | 13.50% | 145 / 125 |
| `CUSTOMER_REFUSED` | 266 | 13.30% | 121 / 145 |
| `COD_NOT_READY` | 245 | 12.25% | 118 / 127 |

- **Language gap:** `customer.preferred_language` is `hi` (675, 33.75%), **`null` (613, 30.65%)**, `en` (452, 22.60%), `ta` (260, 13.00%) — `"hinglish"` never appears in TMS records despite representing **88/300 (29.33%)** of sample conversations.
- **Order profile:** 100% COD (₹199–₹1,649, median ₹899), 10 D2C brands, 10 cities, 1 SKU/order.

## 5. Success Metrics (4-Week Pilot)
*(Source: Client brief & kick-off transcript)*
- Reach every NDR customer within **30 minutes** in their language.
- Pilot-brand **RTO rate**: **31% → <24%**.
- **Re-attempt delivery success**: **>70%**.
- **Median time to resolve**: **<2 hours**.
- **Operational cost per rescued shipment**: **≤₹10**.

## 6. Pilot Scope vs. Non-Scope
- **In Scope:** Automated multilingual chat rescue (en/hi/hinglish/ta), 5-reason workflows, pincode serviceability validation, explicit customer confirmation, idempotent TMS write-back, single reminder + escalation, human takeover console, KPI/cost ledger, exact evaluation APIs, customer demo chat (`/chat`).
- **Out of Scope (Post-Pilot):** Real WhatsApp Business BSP integration, automated payment-link settlement webhooks (not exposed by mock TMS), outbound AI voice calls, multi-region HA failover, SSO/RBAC.

## 7. Key Risks & Mitigations
| Risk | Mitigation |
|---|---|
| Double-booked re-attempts on retry | Persist `TmsOperation` + deterministic `Idempotency-Key` before HTTP call; UTC-safe `SKIP LOCKED` leases; never rotate key. |
| PII leaked to LLM/logs | AES-256-GCM at rest + fail-closed `redactPiiForLlm()` + redacted structured logger. |
| False-positive `STOP` on abuse | Distinguish explicit opt-out from abusive `"stop wasting my time"` (`CLOSED`, no write); ambiguous cues suppress reminders and escalate. |
| Unauthorized discounts/refunds | Hard `BrandConfiguration` flags (`false`) + deterministic `no_promise` guard. |
| TMS `30 req/min`, `5xx`, dropped webhooks | Shared PostgreSQL token bucket (25 rpm sustained), `Retry-After` + backoff/jitter, mandatory polling. |
| Invalid 5-digit pincodes / Sunday IST dates | Regex + `GET /v1/pincodes/{pin}` check; `Asia/Kolkata` current-date `0..+3` validator rejecting Sundays. |
