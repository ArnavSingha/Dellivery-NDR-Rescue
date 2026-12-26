# Dellivery NDR Rescue — Deployment Guide

> **Honest status:** GitHub remote is configured at `https://github.com/ArnavSingha/Dellivery-NDR-Rescue.git`, while **live cloud deployment is still pending** (no live cloud URL has been provisioned or claimed). Everything below is ready to deploy once hosting and secrets are configured.

## Required Production Components
1. **PostgreSQL 16** (managed Postgres: Neon, Supabase, RDS, Railway, or Render).
2. **Next.js App Server** (`npm run build && npm run start`).
3. **Standalone Background Worker** (separate process running `npm run worker:start`, i.e., `tsx src/worker/index.ts`). If reusing the `Dockerfile`, override/disable its `:3000/api/health` `HEALTHCHECK` for the worker container.

## Required Environment Variables (Platform-Managed Secrets)
| Variable | Purpose | Notes |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | Use SSL in production |
| `CREDENTIAL_ENCRYPTION_KEY` | 32-byte base64 AES-256-GCM key | Generate with `crypto.randomBytes(32).toString('base64')` |
| `PII_HASH_PEPPER` | 32-byte base64 HMAC-SHA256 pepper | Separate secret from encryption key |
| `TMS_BASE_URL` | `https://d2fx6o52qv8n2b.cloudfront.net` | No trailing slash |
| `TMS_API_KEY` | Optional default tenant key for background `POLL_NDR_FEED` | Never expose to browser |
| `OPS_API_KEY` | Server-side Ops Desk auth secret | **Never** prefix with `NEXT_PUBLIC_` |
| `ENABLE_EVAL_ENDPOINTS` | `"true"` or `"false"` | Gates `/api/eval/*` |
| `TZ` | `Asia/Kolkata` | Required alongside explicit UTC SQL casts |
| `PILOT_DATA_DIR` | Local eval-only path (optional in prod) | Never deploy raw `.jsonl` datasets |

## Deploy Checklist
1. Apply database migrations safely:
   ```bash
   npx prisma migrate deploy
   npx prisma migrate status
   ```
2. Build & start web app:
   ```bash
   npm run build
   npm run start
   ```
3. Start the separate background worker process with restart policy (`SIGINT`/`SIGTERM` handled gracefully).
4. Run production smoke checks:
   - `GET /api/health` → `{"status":"ok"}`
   - `GET /api/ops/overview` without auth → `401`
   - `POST /api/ops/session` with valid `OPS_API_KEY` → sets `HttpOnly`, `SameSite=Lax`, `Secure` cookie
   - `POST /api/webhooks/tms` → `501` (safely deferred until TMS webhook signing is documented)
   - `POST /api/eval/conversations` with synthetic sandbox AWB → returns exact `{"conversation_id","messages":[{"text"}]}`

## GitHub Publication Pre-Flight Audit
- Confirm `.gitignore` excludes `.env`, `pilot-pack/`, `*.jsonl`, `*.csv`, `ndr_events*`, `sample_conversations*`, `dellivery_pack*`.
- Confirm zero raw pilot dataset files and zero hardcoded secrets exist in the repository before pushing `main` to `https://github.com/ArnavSingha/Dellivery-NDR-Rescue.git`.
