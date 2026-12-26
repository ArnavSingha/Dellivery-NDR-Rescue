import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { DurableJobRunner } from "@/worker/job-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice("Bearer ".length).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Serverless-friendly worker tick endpoint for Vercel Cron or external schedulers.
 * Secured strictly by `Authorization: Bearer <CRON_SECRET>`.
 * Processes up to 5 due ScheduledJob rows via the same DurableJobRunner
 * (`SELECT ... FOR UPDATE SKIP LOCKED`) used by `npm run worker:start`.
 */
export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json(
      { error: "Worker cron endpoint is not configured (CRON_SECRET missing)" },
      { status: 503 },
    );
  }
  if (!isAuthorized(request.headers.get("authorization"), cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const env = getServerEnv();
  const workerId = `cron-${randomUUID().slice(0, 8)}`;
  const runner = new DurableJobRunner({
    prisma,
    encryptionKey: env.CREDENTIAL_ENCRYPTION_KEY,
    piiHashPepper: env.PII_HASH_PEPPER,
    tmsBaseUrl: env.TMS_BASE_URL,
    workerId,
  });

  const maxJobs = 5;
  let processed = 0;
  for (let i = 0; i < maxJobs; i += 1) {
    const didWork = await runner.processOne();
    if (!didWork) break;
    processed += 1;
  }

  return NextResponse.json({ ok: true, workerId, processed });
}
