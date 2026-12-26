import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { logger } from "@/modules/security/logger";
import { DurableJobRunner } from "./job-runner";

const POLL_INTERVAL_MS = 2_000;
let shuttingDown = false;

async function main(): Promise<void> {
  const env = getServerEnv();
  const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;

  const runner = new DurableJobRunner({
    prisma,
    workerId,
    tmsBaseUrl: env.TMS_BASE_URL,
    encryptionKey: env.CREDENTIAL_ENCRYPTION_KEY,
    piiHashPepper: env.PII_HASH_PEPPER,
    defaultTmsApiKey: process.env.TMS_API_KEY,
  });

  const stop = (signal: string) => {
    logger.info("worker.shutdown.requested", { workerId, signal });
    shuttingDown = true;
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));

  logger.info("worker.started", { workerId, pollIntervalMs: POLL_INTERVAL_MS });

  while (!shuttingDown) {
    try {
      const res = await runner.processOne();
      if (!res.processed) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      }
    } catch (err) {
      logger.error("worker.loop.error", { workerId, err });
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  }

  await prisma.$disconnect();
  logger.info("worker.stopped", { workerId });
}

main().catch((err) => {
  logger.error("worker.fatal", { err });
  process.exit(1);
});
