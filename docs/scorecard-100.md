# Dellivery NDR Rescue — 100-Point Rubric Audit (`scorecard-100.md`)

**Live Production URL:** https://dellivery-ndr-rescue-rho.vercel.app
**Public Repository:** https://github.com/ArnavSingha/Dellivery-NDR-Rescue.git
**Database:** Neon PostgreSQL 16 (`ap-southeast-1`, both Prisma migrations applied)

**Strict honesty rule:** Evidence is separated into **Implemented**, **Automated-Tested**, **Live-Verified**, and **Deployed**. No points are fabricated for out-of-scope items.

| Category | Max | Evidence State | Key Source Files | Tests / Live Evidence | Honest Gap |
|---|---:|---|---|---|---|
| **M1 — Discovery** | 10 | **Complete** | `docs/discovery.md`, `docs/reconnaissance.md`, `docs/dataset-analysis.md`, `docs/business-impact.md` | Verified against 2,000 NDRs (`30.65%` null language) + 300 convs + brief/transcript | None |
| **M2 — TMS Integration** | 15 | **Live-Verified & Deployed** | `src/modules/tms/client.ts`, `rate-limiter.ts`, `operation-executor.ts`, `src/modules/ingestion/ndr-poller.ts` | `tms-client.test.ts` (8/8), `db-and-executor` (5/5), live sandbox verified (`REATTEMPT` idempotency replay `reattemptEvents=1`, `ADDRESS_UPDATE`, `PREPAID_PENDING`, `OPT_OUT`) | Webhook signing deferred (`501`) — undocumented by TMS |
| **M3 — Conversation Agent** | 20 | **Live-Verified & Deployed** | `src/modules/conversation/orchestrator.ts`, `state-machine.ts`, `reminders.ts`, `src/modules/language/*`, `src/modules/policy/*` | `npm run test:eval:300` (**300/300**), `unseen-eval` (**70/77** intent, **42/43** lang), `frozen-holdout-100` (**97/100**), `reply-quality` (13/13), `ai-principal-upgrades` (5/5), live Groq `openai/gpt-oss-20b` + `PlaybookRetriever` + `extractTurn` | 3 safe `AMBIGUOUS` misses on holdout (preferable to wrong writes) |
| **M4 — Write-Back & Timeline** | 15 | **Live-Verified & Deployed** | `src/modules/tms/operation-executor.ts`, `src/worker/job-runner.ts`, `src/app/api/cron/worker/route.ts`, `prisma/schema.prisma` | Live production writes verified on real mock TMS sandbox; `RTO` regex hardened for `"cancel and return the order"`; `POST /api/cron/worker` (`CRON_SECRET`-protected) drains due jobs | Full 24/7 daemon uses `npm run worker:start` on a separate non-serverless host |
| **M5 — Ops Console** | 15 | **Live-Verified & Deployed** | `src/app/ops/**`, `src/app/api/ops/**`, `src/modules/ops/*`, `src/components/ops/*` | `HttpOnly` cookie session (zero `sessionStorage` key), Playwright E2E (2/2), live unauth `401` / wrong key `401` / login `200` / paginated inbox / invalid query `400`, deduped KPI math | Single global `OPS_API_KEY` (per-user RBAC planned for Week 1) |
| **M6 — Safety** | 10 | **Live-Verified & Deployed** | `src/modules/security/*`, `src/modules/policy/classifier.ts`, `src/modules/language/llm-provider.ts` | `security.test.ts` (10/10), `hardening-regressions` (3/3), `frozen-holdout-100` opt-out **100% P / 100% R**, fail-closed PII masking, post-LLM promise/fake-success guardrails, live `STOP` → `opted_out: true` | Free-text regex guardrails are defense-in-depth |
| **Engineering** | 15 | **Deployed Live** | `Dockerfile`, `vercel.json`, `neon.ts`, `prisma/migrations/*`, `src/worker/index.ts`, `README.md`, `docs/deployment.md` | Public GitHub + live Vercel + Neon PostgreSQL 16 + `ENABLE_EVAL_ENDPOINTS=true` + `typecheck`/`lint`/`build` green + 9 unit suites (56/56) + 2 Playwright E2E + `POST /api/cron/worker` | Separate always-on worker host optional beyond Vercel |
| **Total Core** | **100** | **Production Live** | — | **Vercel + Neon + Groq + Mock TMS Sandbox all verified** | — |

## Bonus Criteria Status
- **G1 — Evaluation Harness:** **PASS** — `npm run test:eval:300` fails loudly without `PILOT_DATA_DIR`, reports accuracy, safety counters, `totalCostInr`, and `costPerRescuedInr` (`₹/rescued shipment`).
- **G2 — Brand Configuration:** **PASS** — `BrandConfiguration` policy flags enforced in `allowed-actions.ts` & `orchestrator.ts`; `resolveBrandTone()` unified in `playbook-retriever.ts`.
- **Pincode Serviceability:** **PASS (Live-Verified)** — rejects invalid 5-digit `56003` and unserviceable `999999`; accepts serviceable `560038`.
- **Hindi & Tamil Native Scripts:** **PASS (Live-Verified)** — Devanagari & Tamil script detection + templates + `PlaybookRetriever` + Groq.
- **Customer-Facing `/chat` UI:** **PASS (Live-Verified)** — https://dellivery-ndr-rescue-rho.vercel.app/chat backed by real `ConversationOrchestrator` & `HttpOnly` signed session cookie.
- **Outbound Voice Call:** **Out of scope for V1** — intentionally omitted (requires paid telephony provider; documented in `docs/discovery.md`).
