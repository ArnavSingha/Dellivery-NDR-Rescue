import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { EvalService } from "./service";

let cachedService: EvalService | null = null;

export function getEvalService(): EvalService {
  if (!cachedService) {
    const env = getServerEnv();
    cachedService = new EvalService({
      prisma,
      tmsBaseUrl: env.TMS_BASE_URL,
      encryptionKey: env.CREDENTIAL_ENCRYPTION_KEY,
      piiHashPepper: env.PII_HASH_PEPPER,
      workerId: "nextjs-eval-route",
    });
  }
  return cachedService;
}

export function setEvalServiceForTests(service: EvalService | null): void {
  cachedService = service;
}
