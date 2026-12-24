# Dellivery NDR Rescue — Business Impact Simulation

> **Strict transparency:** Sections 1–2 contain **verified historical dataset facts** from the 2,000-row `ndr_events.jsonl` pilot pack. Section 3 contains **explicit simulation assumptions** and **projected financial impact** — these are **NOT** claimed as realized savings until measured on live pilot shipments.

---

## 1. Historical Dataset Facts (`2,000` NDR Events)

### By Failure Reason
| `reason_code` | Count | Share | Attempt 1 | Attempt 2 |
|---|---:|---:|---:|---:|
| `CUSTOMER_NOT_REACHABLE` | 757 | 37.85% | 361 | 396 |
| `ADDRESS_ISSUE` | 462 | 23.10% | 240 | 222 |
| `FUTURE_DELIVERY_REQUESTED` | 270 | 13.50% | 145 | 125 |
| `CUSTOMER_REFUSED` | 266 | 13.30% | 121 | 145 |
| `COD_NOT_READY` | 245 | 12.25% | 118 | 127 |
| **Total** | **2,000** | **100.00%** | **985 (49.25%)** | **1,015 (50.75%)** |

### By `customer.preferred_language`
| Value | Count | Share | Operational Note |
|---|---:|---:|---|
| `hi` | 675 | 33.75% | Devanagari hint (customers may reply in Hinglish) |
| `null` (missing) | **613** | **30.65%** | Defaults to English; switches dynamically on reply |
| `en` | 452 | 22.60% | English hint |
| `ta` | 260 | 13.00% | Tamil hint |

### Brand Distribution (10 Brands, Balanced)
The Souled Store (232), Bombay Shaving Co (215), boAt (201), Lenskart Lite (201), Sugar Cosmetics (200), Snitch (199), Wakefit (198), Bewakoof (196), Plum (194), Mamaearth (164).

### City Distribution (10 Cities, Balanced)
Hyderabad (218), Delhi (211), Bengaluru (209), Pune (209), Lucknow (205), Patna (204), Mumbai (198), Chennai (196), Coimbatore (185), Jaipur (165).

### Benchmark Costs (from `client_brief.md` & `kickoff_transcript.md`)
- Current Gurugram desk reach rate: **~35%** (phone + spreadsheet).
- Current pilot-brand RTO rate: **31%** (target: **< 24%**).
- Cost per RTO (two-way freight): **₹150 – ₹200**.
- Target operational cost per rescued shipment: **≤ ₹10**.

---

## 2. Recovery Opportunity Mix (from 300-Sample Pattern Reference)
In the 2,000-NDR batch, **1,734 / 2,000 (86.7%)** fall under potentially recoverable reasons (`CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, `FUTURE_DELIVERY_REQUESTED`, `COD_NOT_READY`), while **266 (13.3%)** are `CUSTOMER_REFUSED` (where the majority become legitimate confirmed RTOs, plus abuse/discount escalations).

---

## 3. Projected Financial Impact (Three Scenarios per 2,000 NDRs)

### Explicit Assumptions
| Parameter | Conservative | Expected | Optimistic |
|---|---:|---:|---:|
| Digital outreach reach rate | 80% | 92% | 97% |
| Customer response rate (of reached) | 55% | 70% | 82% |
| Resolution agreement rate (reattempt / address / prepaid) | 60% | 72% | 80% |
| Physical re-attempt delivery success rate | 65% | 72% | 78% |
| Operational cost per contacted NDR (messaging + compact LLM) | ₹3.50 | ₹2.20 | ₹1.50 |
| RTO freight cost avoided (midpoint ₹175; range ₹150–₹200) | ₹150 | ₹175 | ₹200 |

### Projected Results per 2,000 NDRs *(Simulated — Not Realized Outcomes)*
| Metric | Conservative | Expected | Optimistic |
|---|---:|---:|---:|
| Reached NDRs | 1,600 | 1,840 | 1,940 |
| Responding customers | 880 | 1,288 | 1,591 |
| Synced rescue actions scheduled | 528 | 927 | 1,273 |
| Est. physical deliveries saved | **343** | **668** | **993** |
| Gross RTO cost avoided (₹) | ₹51,450 | ₹1,16,900 | ₹1,98,600 |
| Total automation cost (₹) | ₹5,600 | ₹4,048 | ₹2,910 |
| **Cost per rescued delivery (₹)** | **₹16.33** *(above ₹10 target)* | **₹6.06** *(meets ≤ ₹10)* | **₹2.93** *(meets ≤ ₹10)* |
| **Net projected freight savings (₹ / 2,000 NDRs)** | **₹45,850** | **₹1,12,852** | **₹1,95,690** |
| Human desk escalations (~15–25% of NDRs) | ~500 | ~380 | ~280 |

---

## 4. Measured Local Outcomes vs. Simulation
- **Actually measured locally (this repo):**
  - 300/300 replay accuracy on the supplied sample pack (`0` duplicate writes, `0` false opt-outs, `0` false success messages).
  - Live TMS sandbox verified across all 5 write endpoints (`REATTEMPT_SCHEDULED`, `ADDRESS_UPDATE`, `PREPAID_PENDING`, `RTO_CONFIRMED`, `opted_out: true`).
  - Measured deterministic-first unit cost per conversation in demo/replay: **₹0.70 – ₹1.40** (messaging only when `NullLlmProvider` handles deterministic turns; compact LLM adds ~₹0.05–₹0.25 on ambiguous turns).
- **Not yet measured:** Real customer response rates, physical courier delivery success rates after rescue, and actual production RTO reduction over 4 weeks.
