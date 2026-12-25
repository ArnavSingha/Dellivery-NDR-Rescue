# Dellivery NDR Rescue — 100-Point Rubric Audit (`scorecard-100.md`)

**Strict honesty rule:** Evidence is separated into **Implemented**, **Automated-Tested**, **Live-Verified**, and **Deployed**. No points are fabricated for un-deployed items.

| Category | Max | Evidence State | Key Source Files | Tests / Live Evidence | Honest Gap |
|---|---:|---|---|---|---|
| **M1 — Discovery** | 10 | **Complete (Local)** | `docs/discovery.md`, `docs/reconnaissance.md`, `docs/dataset-analysis.md`, `docs/business-impact.md` | Verified against 2,000 NDRs + 300 convs + brief/transcript | None |
| **M2 — TMS Integration** | 15 | **Live-Verified** | `src/modules/tms/client.ts`, `rate-limiter.ts`, `operation-executor.ts`, `src/modules/ingestion/ndr-poller.ts` | `tms-client.test.ts` (8/8), `db-and-executor` (5/5), live sandbox verified (`GET /v1/ndr`, `GET /v1/pincodes`, `GET /v1/shipments`, all 5 writes + idempotency replay `timeline: 2`) | Webhook signing deferred (`501`) — undocumented by TMS |
| **M3 — Conversation Agent** | 20 | **Live-Verified (LLM + 300 Replay)** | `src/modules/conversation/orchestrator.ts`, `state-machine.ts`, `reminders.ts`, `src/modules/language/*`, `src/modules/policy/*` | `npm run test:eval:300` (**300/300**, `101.2s`), `unseen-eval` (**70/77** intent, **42/43** lang), `frozen-holdout-100` (**97/100**), **live Groq `openai/gpt-oss-20b` verified (2/2, zero PII)** | 3 safe `AMBIGUOUS` misses on holdout (preferable to wrong writes) |
| **M4 — Write-Back & Timeline** | 15 | **Live-Verified** | `src/modules/tms/operation-executor.ts`, `src/worker/job-runner.ts`, `prisma/schema.prisma` | All 5 writes verified live (`REATTEMPT_SCHEDULED`, `ADDRESS_UPDATE`, `PREPAID_PENDING`, `RTO_CONFIRMED`, `opted_out: true`); `day3-eval-e2e` (6/6) proves lost-response recovery & `NEEDS_REVIEW` | None locally |
| **M5 — Ops Console** | 15 | **Browser-Verified** | `src/app/ops/**`, `src/app/api/ops/**`, `src/modules/ops/*`, `src/components/ops/*` | `playwright` E2E (2/2), `day4-ops-and-worker` (6/6): KPIs, AWB search, filters, masked chat, timeline, Take Over / Release to AI, cross-brand `403`, unauth `401` | Not deployed publicly yet |
| **M6 — Safety** | 10 | **Verified** | `src/modules/security/*`, `src/modules/policy/classifier.ts`, `next.config.ts` | `security.test.ts` (10/10), `hardening-regressions` (3/3), `frozen-holdout-100` opt-out **100% P / 100% R**, ambiguous `possibleOptOut` suppression, Git history scan | None |
| **Engineering** | 15 | **Local Complete / Deploy Pending** | `Dockerfile`, `docker-compose.yml`, `prisma/migrations/*`, `src/worker/index.ts`, `README.md`, `docs/deployment.md`, `docs/security-audit.md` | **12/12 Vitest files (61/61 tests)**, **2/2 Playwright**, `typecheck`/`lint`/`build`/`prisma` all **PASS**, clean local Git history | **Public GitHub push & cloud deployment not yet run** |
| **Total Core** | **100** | **Local Engineering Ready** | — | **All local gates + live TMS + live Groq verified** | **Only external push & deploy pending** |

## Bonus Criteria Status
- **G1 — Evaluation Harness:** **PASS** — `npm run test:eval:300` (**300/300**), per-language & per-reason breakdown, cost tracking, explicit fail-loud missing-dataset guard.
- **G2 — Brand Configuration:** **PASS (Schema + Policy)** — `BrandConfiguration` model in Prisma (`allowPrepaidSwitch`, `allowAddressUpdate`, `allowDiscounts`, `allowRefundPromises`, `allowFreeDelivery`, `maxReminders`, `opsContactText`, `targetCostPerRescueInr`) enforced in `allowed-actions.ts` & `orchestrator.ts`.
- **Pincode Serviceability:** **PASS (Live-Verified)** — `560038` (`serviceable: true`) and `999999` (`serviceable: false`).
- **Hindi & Tamil Native Scripts:** **PASS** — Unicode detection + native templates across all 5 reasons & 300/300 replay.
- **Customer-Facing `/chat` UI:** **PASS** — Mobile-first WhatsApp-style demo chat backed by real `ConversationOrchestrator` & HttpOnly signed session cookie.
