# Dellivery NDR Rescue

Production-minded multilingual COD delivery rescue platform built as a modular monolith with Next.js, TypeScript, PostgreSQL, Prisma, Tailwind CSS, shadcn/ui foundation, Zod, and Vitest.

## Status
- **Phase 0 (Reconnaissance):** Complete — see `docs/reconnaissance.md`, `docs/dataset-analysis.md`, `docs/tms-contract.md`, `docs/open-questions.md`.
- **Phase 1 (Architecture):** Complete — see `docs/architecture.md`, `docs/database-design.md`, `docs/conversation-state-machine.md`, `docs/tms-reliability.md`, `docs/security-design.md`, `docs/risk-register.md`, `docs/implementation-roadmap.md`.
- **Day 1 (Foundation, DB, TMS Adapter, Security, Eval Route Shells):** In progress / implemented.

## Setup
1. Copy `.env.example` to `.env` and populate `DATABASE_URL`, `CREDENTIAL_ENCRYPTION_KEY`, `PII_HASH_PEPPER`, and `PILOT_DATA_DIR`.
2. Start PostgreSQL (local PostgreSQL 16 service or `docker compose up -d`).
3. Install dependencies: `npm install`.
4. Generate Prisma client & run migrations: `npm run db:generate && npm run db:deploy`.
5. Run verification: `npm run typecheck && npm run lint && npm test`.

## Dataset Hygiene
Keep raw pilot files outside this workspace and reference them only through `PILOT_DATA_DIR`. Raw `.jsonl` files and secrets are excluded via `.gitignore`.

## Evaluation Endpoints (Gated by `ENABLE_EVAL_ENDPOINTS`)
- `POST /api/eval/conversations` — `{"awb":"...","tms_api_key":"..."}` → `{"conversation_id":"...","messages":[{"text":"..."}]}`
- `POST /api/eval/conversations/{id}/messages` — `{"text":"..."}` → `{"messages":[{"text":"..."}]}`
