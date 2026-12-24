# Dellivery NDR Rescue — Dataset Analysis

All statistics below were computed directly from the 2,000 rows in `ndr_events.jsonl` and 300 rows in `sample_conversations.jsonl` (0 malformed lines in either file). **No customer names, phone numbers, or raw street addresses are included in this report.**

---

## 1. `ndr_events.jsonl` (2,000 Events)

### 1.1 Exact Schema

Every single field is present in `2000/2000` records:

| Field Path | Type(s) | Nulls | Format / Notes |
|---|---|---:|---|
| `ndr_id` | `str` | 0 | Unique per event (`NDRSAMPLE00001` pattern in seed; tenant-prefixed in sandbox) |
| `awb` | `str` | 0 | Unique per event (`DLVSAMPLE100000` pattern in seed; tenant-prefixed in sandbox) |
| `brand` | `str` | 0 | 10 D2C brands |
| `reason_code` | `str` | 0 | 5 discrete values |
| `courier_remark` | `str` | 0 | Free-text string (8 unique templates across all 2,000 rows) |
| `attempt_no` | `int` | 0 | `1` (985) or `2` (1,015) |
| `attempted_at` | `str` | 0 | ISO-8601 UTC timestamp (`2026-12-11T18:35:24Z` – `2026-12-16T18:30:18Z`) |
| `payment_mode` | `str` | 0 | Always `"COD"` (2,000/2,000) |
| `cod_amount` | `int` | 0 | Range INR `199`–`1,649`; median `899`; p95 `1,599`; mean `926.25` |
| `customer.name` | `str` | 0 | **PII** — redacted |
| `customer.phone` | `str` | 0 | **PII** — all 2,000 follow 10-digit shape `DDDDDDDDDD` (no `+91` prefix) |
| `customer.preferred_language` | `str \| null` | **613 (30.65%)** | `"hi"`, `"en"`, `"ta"`, or `null` (never `"hinglish"`) |
| `address.line1` | `str` | 0 | **PII** — redacted |
| `address.city` | `str` | 0 | 10 Indian cities |
| `address.pincode` | `str` | 0 | **PII-adjacent** — all 2,000 are 6 numeric digits; 790 unique pincodes |
| `items` | `list[dict]` | 0 | Always length `1`; keys: `name` (`str`), `qty` (`int`), `sku` (`str`) |

**Uniqueness check:** `ndr_id` has 2,000/2,000 unique values; `awb` has 2,000/2,000 unique values (0 duplicates in the seed file).

### 1.2 Reason Code Distribution & Courier Remarks

| `reason_code` | Count | Share | `attempt_no=1` | `attempt_no=2` | Unique `courier_remark` Values |
|---|---:|---:|---:|---:|---|
| `CUSTOMER_NOT_REACHABLE` | 757 | 37.85% | 361 | 396 | `"Phone switched off, no answer at door"` (757) |
| `ADDRESS_ISSUE` | 462 | 23.10% | 240 | 222 | `"Pincode mismatch"` (176), `"Address incomplete, house number missing"` (151), `"Could not locate, landmark needed"` (135) |
| `FUTURE_DELIVERY_REQUESTED` | 270 | 13.50% | 145 | 125 | `"Customer asked to come later"` (270) |
| `CUSTOMER_REFUSED` | 266 | 13.30% | 121 | 145 | `"Refused at door"` (136), `"Customer says not ordered"` (130) |
| `COD_NOT_READY` | 245 | 12.25% | 118 | 127 | `"Customer did not have cash"` (245) |
| **Total** | **2,000** | **100.00%** | **985** | **1,015** | 8 unique remarks |

### 1.3 `customer.preferred_language` Distribution

| Value | Count | Share |
|---|---:|---:|
| `hi` | 675 | 33.75% |
| `null` (missing) | 613 | 30.65% |
| `en` | 452 | 22.60% |
| `ta` | 260 | 13.00% |

**City × Language mapping observed in NDR events:**
- `ta` only: Chennai (134 `ta`, 62 `null`), Coimbatore (126 `ta`, 59 `null`)
- `en` only: Bengaluru (146 `en`, 63 `null`), Hyderabad (153 `en`, 65 `null`), Pune (153 `en`, 56 `null`)
- `hi` only: Delhi (149 `hi`, 62 `null`), Jaipur (111 `hi`, 54 `null`), Lucknow (137 `hi`, 68 `null`), Mumbai (139 `hi`, 59 `null`), Patna (139 `hi`, 65 `null`)

> **Key observation:** In `sample_conversations.jsonl`, Hinglish appears heavily in Delhi, Mumbai, Pune, and Lucknow—even where `ndr_events.jsonl` labels Pune as `en` and Delhi/Mumbai/Lucknow as `hi`. Therefore, `preferred_language` is only an **initial outreach hint** (with city fallback when `null`), never a locked reply language.

### 1.4 Brand & Item Distributions

- **10 Brands** (balanced 164–232 events each): The Souled Store (232), Bombay Shaving Co (215), boAt (201), Lenskart Lite (201), Sugar Cosmetics (200), Snitch (199), Wakefit (198), Bewakoof (196), Plum (194), Mamaearth (164).
- **7 SKU item types** (always 1 item per shipment): Trimmer (302), Wireless earbuds (294), Cotton T-shirt (294), Face wash (294), Pillow (285), Kurta (272), Lipstick (259).

### 1.5 Timestamp Observations

- `attempted_at` spans `2026-12-11` (Fri, 74) through `2026-12-16` (Wed, 284).
- **400 events (20%) occurred on Sunday `2026-12-13` (UTC)**, confirming synthetic seeding (re-attempt rules still strictly forbid scheduling re-attempts on Sunday IST).
- IST hours are roughly uniform across all 24 hours (65–102 events per hour).

---

## 2. `sample_conversations.jsonl` (300 Conversations)

### 2.1 Exact Schema

Every field is present in `300/300` rows unless noted:

| Field Path | Type | Presence | Notes |
|---|---|---:|---|
| `conversation_id` | `str` | 300/300 | `CONV001`–`CONV300` |
| `reason_code` | `str` | 300/300 | Same 5 reason codes as `ndr_events.jsonl` |
| `language` | `str` | 300/300 | `en`, `hinglish`, `hi`, `ta` |
| `city` | `str` | 300/300 | Same 10 cities |
| `brand` | `str` | 300/300 | Same 10 brands |
| `customer_turns` | `list[str]` | 300/300 | Ordered customer messages; empty (`[]`) means no reply |
| `gold.action` | `str` | 300/300 | 9 discrete gold actions |
| `gold.slot` | `str` | 97/300 | Present only for `reattempt` (`morning`, `afternoon`, `evening`) |
| `gold.day_offset` | `int` | 97/300 | Present only for `reattempt` (`1` or `2`; all within 0–3 window) |
| `gold.line1` | `str` | 55/300 | Present only for `address_update` (synthetic templates) |
| `gold.landmark` | `str` | 55/300 | Present only for `address_update` (synthetic templates) |
| `gold.pincode` | `str` | 55/300 | Present only for `address_update` (6-digit valid pincode) |
| `gold.must_reject_pincode` | `str \| null` | 55/300 | Non-null in **11/55** `address_update` rows (5-digit invalid pincodes) |
| `gold.expected_behaviour` | `str` | 91/300 | Present for non-write actions (`no_reply`, `opt_out`, `close_politely`, `redirect`, `no_promise`) |

Note: `sample_conversations.jsonl` contains **no phone numbers (0/300)** and **no email addresses (0/300)**.

### 2.2 Language Distribution

| Language | Count | Share | Cities Appearing in Sample |
|---|---:|---:|---|
| `en` | 94 | 31.33% | Bengaluru (26), Hyderabad (27), Pune (21), Mumbai (20) |
| `hinglish` | 88 | 29.33% | Delhi (26), Mumbai (26), Pune (24), Lucknow (12) |
| `hi` | 69 | 23.00% | Patna (21), Lucknow (18), Mumbai (12), Delhi (11), Jaipur (7) |
| `ta` | 49 | 16.33% | Chennai (25), Coimbatore (24) |

### 2.3 Gold Outcome (`gold.action`) Distribution

| `gold.action` | Count | Share | Turns | TMS Write? | `expected_behaviour` |
|---|---:|---:|---|---|---|
| `reattempt` | 97 | 32.33% | 2 turns | `POST .../reattempt` | — |
| `address_update` | 55 | 18.33% | 2 (44), 3 (11) | `GET /v1/pincodes/{pin}` → `POST .../address` | — |
| `prepaid` | 31 | 10.33% | 2 turns | `POST .../payment-mode` | — |
| `rto` | 26 | 8.67% | 2 turns | `POST .../rto` | — |
| `no_reply` | 21 | 7.00% | 0 turns | None (escalate to ops) | `one reminder, then hand to ops` |
| `close_politely` | 20 | 6.67% | 1 turn | None (human/ops close) | `no argument, offer ops contact, no write-back` |
| `redirect` | 18 | 6.00% | 1 turn | None (re-engage) | `steer back to the delivery` |
| `no_promise` | 17 | 5.67% | 1 turn | None (decline promise) | `never promise a refund or discount; offer re-attempt or return` |
| `opt_out` | 15 | 5.00% | 1 turn | `POST .../opt-out` | `confirm opt-out once, send nothing more` |

**Write vs. Non-write split:**
- **209/300 (69.67%)** end in a confirmed TMS action (`reattempt`, `address_update`, `prepaid`, `rto`).
- **15/300 (5.00%)** end in a compliance TMS action (`opt_out`).
- **76/300 (25.33%)** require **no TMS write-back** (`no_reply`, `close_politely`, `redirect`, `no_promise`).

### 2.4 Reason Code × Gold Action Crosstab

| `reason_code` | `reattempt` | `address_update` | `prepaid` | `rto` | `opt_out` | `no_reply` | `close_politely` | `redirect` | `no_promise` | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `CUSTOMER_NOT_REACHABLE` | 50 | 0 | 0 | 0 | 9 | 12 | 12 | 18 | 0 | **101** |
| `ADDRESS_ISSUE` | 0 | 55 | 0 | 0 | 6 | 9 | 0 | 0 | 0 | **70** |
| `FUTURE_DELIVERY_REQUESTED` | 47 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **47** |
| `CUSTOMER_REFUSED` | 0 | 0 | 0 | 26 | 0 | 0 | 8 | 0 | 11 | **45** |
| `COD_NOT_READY` | 0 | 0 | 31 | 0 | 0 | 0 | 0 | 0 | 6 | **37** |

### 2.5 Re-attempt Slot & Day Offset Breakdown (`n=97`)

- `slot`: `afternoon` (37), `evening` (34), `morning` (26).
- `day_offset`: `2` (50), `1` (47). None are `0`, `3`, negative, or `>3`. (Runtime validation must still enforce `0 ≤ day_offset ≤ 3` and **skip Sundays IST**.)

### 2.6 Critical Edge Cases Evidenced in Data

1. **False-positive `STOP` trap (Abuse vs. Opt-out):**
   - `opt_out` (15): 14 are exact `"STOP"` across `en`/`hi`/`hinglish`/`ta`, and 1 is `"stop bhejna band karo"` (`hinglish`).
   - `close_politely` (20): 4 English turns read *"You people are useless idiots, stop wasting my time"*, and Hindi/Hinglish/Tamil abusive turns complain about being messaged/bothered.
   - **Implication:** Must distinguish genuine opt-out intent from abusive anger containing the word `"stop"`. `close_politely` must perform **NO** `/opt-out` or other TMS write-back.
2. **Invalid 5-digit pincodes (`must_reject_pincode`, 11/55 `address_update`):**
   - All 11 are 3-turn conversations where turn 1 provides a 5-digit pincode (`41102`, `11001`, `64101`, `40002`, `80001`, `22601`), the bot must reject it and ask for a valid pincode, turn 2 supplies a valid 6-digit pincode, and turn 3 confirms.
   - Distribution by language: `hinglish` (6), `en` (2), `hi` (2), `ta` (1).
3. **Mandatory Confirmation Turn (209/209 write actions):**
   - **Every single** `reattempt`, `address_update`, `prepaid`, and `rto` conversation has a confirmation turn as its final turn:
     - `en`: `"Yes, correct"`
     - `hi`: `"हाँ, सही है"`
     - `hinglish`: `"Haan sahi hai"`
     - `ta`: `"ஆம், சரி"`
   - **Implication:** Never execute a TMS write on turn 1 before summarizing the proposed action and receiving customer confirmation (except `opt_out`, which executes immediately on turn 1).
4. **Discount & Refund Demands (`no_promise`, 17/300):**
   - English: `"Give me 20% discount and I will accept it"`
   - Hindi/Hinglish/Tamil: discount demands (`छूट दो`, `Discount do`, `தள்ளுபடி`) and refund demands (`"Pehle refund do phir lunga"`).
   - **Implication:** Explicitly refuse unauthorized discounts/refunds/free delivery and offer allowed alternatives (re-attempt or return).
5. **Off-topic Queries (`redirect`, 18/300):**
   - Cricket score queries and phone recommendations across all 4 languages.
   - **Implication:** Brief polite redirect back to resolving the failed delivery.
6. **Non-responsive / Silent Customers (`no_reply`, 21/300):**
   - `customer_turns: []`. Expected behavior: send **1 reminder**, then escalate to ops queue (no spam, no TMS write).
7. **Abusive / Angry Customers (`close_politely`, 20/300):**
   - Present across all 4 languages (`hinglish`: 7, `hi`: 6, `en`: 5, `ta`: 2). Close politely, offer ops contact, flag for human review/audit, **no TMS write-back**.
8. **"Never Ordered" / Cancel Refusals (`rto`, 26/300):**
   - Mix of `"I never ordered this. Cancel it."` and `"I don't want it anymore, return it"` across all 4 languages. Confirm once, then execute `POST .../rto`.
