# Dellivery NDR Rescue — Phase 0 Final Gap Analysis

Inspected directly from the live repository source code (no assumptions from previous reports).

## Answers to the 7 Audit Questions

| # | Question | Verified Answer |
|---|---|---|
| 1 | **Is a real LLM provider currently configured?** | **No.** Only `LlmProvider` and `NullLlmProvider` exist in `src/modules/language/llm-provider.ts`. No `LLM_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY` is configured in `.env`. |
| 2 | **Does the actual conversation pipeline invoke it?** | **Yes (via `callLlmSafely`):** `ConversationOrchestrator` invokes `this.llmProvider` on `AMBIGUOUS` turns after fail-closed `redactPiiForLlm()`. However, because the default is `NullLlmProvider`, it currently returns no intent hint and costs `₹0`. |
| 3 | **What percentage of runtime intent understanding depends on deterministic rules?** | **100%** currently. All intent classification, slot/date/pincode extraction, confirmation detection, STOP vs. abuse, and no-promise guards run deterministically. |
| 4 | **Is there a working customer-facing chat UI?** | **No.** Only the internal Ops Desk UI exists under `/ops` (`/ops`, `/ops/inbox`, `/ops/conversations/[id]`, `/ops/analytics`). There is no `/chat` WhatsApp-style customer experience yet. |
| 5 | **Can an external user interact with the system without calling evaluation APIs manually?** | **No.** Without `/chat`, testing a customer conversation requires `curl` / automated tests calling `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages`. |
| 6 | **Is production deployment reproducible?** | **Partially.** `docker-compose.yml` exists for local PostgreSQL, and `docs/deployment.md` documents env vars & migrations, but there is **no production `Dockerfile`** for running the Next.js server and separate persistent Node.js worker reproducibly. |
| 7 | **Are any critical features still placeholders?** | Two intentional gaps remain: (a) `POST /api/webhooks/tms` returns `501` (deferred safely because TMS webhook signing/HMAC is undocumented), and (b) `NullLlmProvider` is the default until a real provider key is configured. Everything else (DB, outbox, worker, rate limiter, TMS adapter, eval endpoints, Ops Desk, Playwright E2E) is live and verified. |

## Priority Upgrade Plan (Closing These Exact Gaps)
1. **P0 — Real LLM Provider:** Implement `OpenAiCompatibleLlmProvider` behind `LlmProvider` (structured JSON output, Zod validation, timeout, bounded retries, token/INR cost ledger, fail-closed PII redaction, deterministic fallback when unconfigured).
2. **P0 — Customer-Facing `/chat` UI:** Mobile-first WhatsApp-style chat connected to `ConversationOrchestrator` + PostgreSQL using signed HttpOnly customer session cookies and safe synthetic demo shipments (zero TMS/Ops secrets exposed to browser).
3. **P1 — Independent Unseen 105-Scenario Evaluation:** Brand-new synthetic scenarios separate from the supplied 300-sample regression suite; report exact failures honestly.
4. **P1 — Business Impact Simulation (`docs/business-impact.md`):** Grounded in all 2,000 real NDR events with Conservative / Expected / Optimistic scenarios.
5. **P0 — Production `Dockerfile` + Updated `docs/deployment.md`:** Reproducible multi-stage container for both Next.js app and separate persistent worker.
6. **P1 — `docs/final-demo-script.md`:** Complete truthful walkthrough + 9 stakeholder Q&As.
