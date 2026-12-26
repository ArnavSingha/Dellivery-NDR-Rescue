import {
  Prisma,
  type PrismaClient,
  type ScheduledJob,
  type ScheduledJobType,
  type TmsOperation,
} from "@prisma/client";
import { ReminderService } from "@/modules/conversation/reminders";
import { NdrPoller } from "@/modules/ingestion/ndr-poller";
import {
  decryptSecret,
  deserializeEnvelope,
} from "@/modules/security/crypto";
import { logger } from "@/modules/security/logger";
import { TmsClient } from "@/modules/tms/client";
import {
  type AmbiguousWriteReconciler,
  TmsOperationExecutor,
} from "@/modules/tms/operation-executor";
import { PostgresTmsRateLimiter } from "@/modules/tms/rate-limiter";
import type { HttpTransport, TmsRawObject } from "@/modules/tms/types";

/**
 * Live-verified reconciler based on captured GET /v1/shipments/{awb} contract:
 *   { awb, status, payment_mode, next_attempt: {date, slot}|null, address: {pincode}, opted_out, timeline }
 */
export function buildLiveShipmentReconciler(
  encryptionKey: string,
): AmbiguousWriteReconciler {
  return ({ operation, shipmentResponse }) => {
    const rawPayload = JSON.parse(
      decryptSecret(
        deserializeEnvelope(operation.requestPayloadEnc),
        encryptionKey,
      ),
    ) as Record<string, unknown>;

    const status = String(shipmentResponse.status ?? "").toUpperCase();
    const paymentMode = String(shipmentResponse.payment_mode ?? "").toUpperCase();
    const nextAttempt = shipmentResponse.next_attempt as TmsRawObject | null | undefined;
    const addr = shipmentResponse.address as TmsRawObject | undefined;

    if (operation.operationType === "OPT_OUT") {
      return shipmentResponse.opted_out === true
        ? "PROVEN_SUCCEEDED"
        : "INCONCLUSIVE";
    }
    if (operation.operationType === "REATTEMPT") {
      if (
        status === "REATTEMPT_SCHEDULED" &&
        nextAttempt &&
        nextAttempt.date === rawPayload.date &&
        nextAttempt.slot === rawPayload.slot
      ) {
        return "PROVEN_SUCCEEDED";
      }
      return "INCONCLUSIVE";
    }
    if (operation.operationType === "PAYMENT_MODE_PREPAID") {
      // Live sandbox returns payment_mode: "PREPAID_PENDING" immediately after switch
      return paymentMode.includes("PREPAID")
        ? "PROVEN_SUCCEEDED"
        : "INCONCLUSIVE";
    }
    if (operation.operationType === "ADDRESS_UPDATE") {
      if (!addr) {
        return "INCONCLUSIVE";
      }
      const normalize = (val: unknown): string =>
        String(val ?? "").trim().toLowerCase();
      const checks: Array<[key: string, expected: unknown]> = [
        ["pincode", rawPayload.pincode],
      ];
      for (const key of ["line1", "city", "landmark"] as const) {
        if (
          rawPayload[key] !== undefined &&
          rawPayload[key] !== null &&
          String(rawPayload[key]).trim() !== ""
        ) {
          checks.push([key, rawPayload[key]]);
        }
      }
      for (const [key, expected] of checks) {
        const actualRaw = addr[key];
        if (actualRaw === undefined || actualRaw === null) {
          return "INCONCLUSIVE";
        }
        if (normalize(actualRaw) !== normalize(expected)) {
          return "PROVEN_NOT_APPLIED";
        }
      }
      return "PROVEN_SUCCEEDED";
    }
    if (operation.operationType === "RTO") {
      return status.includes("RTO") ? "PROVEN_SUCCEEDED" : "INCONCLUSIVE";
    }
    return "INCONCLUSIVE";
  };
}

export interface JobRunnerConfig {
  prisma: PrismaClient;
  workerId: string;
  tmsBaseUrl: string;
  encryptionKey: string;
  piiHashPepper: string;
  leaseDurationMs?: number;
  defaultTmsApiKey?: string;
  transport?: HttpTransport;
  now?: () => Date;
}

export class DurableJobRunner {
  private readonly prisma: PrismaClient;
  private readonly workerId: string;
  private readonly tmsBaseUrl: string;
  private readonly encryptionKey: string;
  private readonly leaseDurationMs: number;
  private readonly defaultTmsApiKey?: string;
  private readonly transport?: HttpTransport;
  private readonly now: () => Date;
  private readonly rateLimiter: PostgresTmsRateLimiter;
  private readonly executor: TmsOperationExecutor;
  private readonly reminders: ReminderService;
  private readonly poller: NdrPoller;

  constructor(config: JobRunnerConfig) {
    this.prisma = config.prisma;
    this.workerId = config.workerId;
    this.tmsBaseUrl = config.tmsBaseUrl;
    this.encryptionKey = config.encryptionKey;
    this.leaseDurationMs = config.leaseDurationMs ?? 30_000;
    this.defaultTmsApiKey = config.defaultTmsApiKey;
    this.transport = config.transport;
    this.now = config.now ?? (() => new Date());
    this.rateLimiter = new PostgresTmsRateLimiter(config.prisma);
    this.executor = new TmsOperationExecutor(config.prisma, {
      encryptionKey: config.encryptionKey,
      workerId: config.workerId,
      reconciler: buildLiveShipmentReconciler(config.encryptionKey),
    });
    this.reminders = new ReminderService(config.prisma, {
      encryptionKey: config.encryptionKey,
    });
    this.poller = new NdrPoller({
      prisma: config.prisma,
      encryptionKey: config.encryptionKey,
      piiHashPepper: config.piiHashPepper,
    });
  }

  /**
   * Atomically leases one due job (or recovers an expired stale lease) using
   * PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED`.
   */
  async leaseNextJob(
    allowedTypes?: ScheduledJobType[],
  ): Promise<ScheduledJob | null> {
    if (allowedTypes && allowedTypes.length === 0) {
      return null;
    }
    const current = this.now();
    const leaseExpiresAt = new Date(current.getTime() + this.leaseDurationMs);
    const allowedClause =
      allowedTypes && allowedTypes.length > 0
        ? Prisma.sql`AND "jobType"::text = ANY(${allowedTypes}::text[])`
        : Prisma.empty;

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "ScheduledJob"
        WHERE (
            ("status" = 'PENDING' AND "runAt" <= (${current}::timestamptz AT TIME ZONE 'UTC'))
            OR ("status" = 'LEASED' AND "leaseExpiresAt" < (${current}::timestamptz AT TIME ZONE 'UTC'))
          )
          ${allowedClause}
        ORDER BY "runAt" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `;

      const row = rows[0];
      if (!row) return null;

      const job = await tx.scheduledJob.findUnique({ where: { id: row.id } });
      if (!job) return null;

      return tx.scheduledJob.update({
        where: { id: job.id },
        data: {
          status: "LEASED",
          lockedBy: this.workerId,
          lockedAt: current,
          leaseExpiresAt,
          attempts: { increment: 1 },
        },
      });
    });
  }

  async processOne(customHandlers?: Partial<Record<ScheduledJobType, (job: ScheduledJob) => Promise<void>>>): Promise<{
    processed: boolean;
    jobId?: string;
    jobType?: ScheduledJobType;
    outcome?: "COMPLETED" | "RETRIED" | "FAILED";
  }> {
    const job = await this.leaseNextJob();
    if (!job) return { processed: false };

    try {
      const custom = customHandlers?.[job.jobType];
      if (custom) {
        await custom(job);
      } else {
        await this.dispatchJob(job);
      }

      await this.prisma.scheduledJob.update({
        where: { id: job.id },
        data: {
          status: "COMPLETED",
          completedAt: this.now(),
          lockedBy: null,
          lockedAt: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      });
      return {
        processed: true,
        jobId: job.id,
        jobType: job.jobType,
        outcome: "COMPLETED",
      };
    } catch (err) {
      const current = this.now();
      const message =
        err instanceof Error ? err.message : "Unknown worker job error";
      const exhausted = job.attempts >= job.maxAttempts;
      const backoffMs = Math.min(
        60_000,
        1_000 * Math.pow(2, Math.max(0, job.attempts - 1)) * (0.7 + Math.random() * 0.6),
      );

      logger.warn("worker.job.failed", {
        workerId: this.workerId,
        jobId: job.id,
        jobType: job.jobType,
        attempt: job.attempts,
        exhausted,
        error: message,
      });

      await this.prisma.scheduledJob.update({
        where: { id: job.id },
        data: {
          status: exhausted ? "FAILED" : "PENDING",
          runAt: exhausted ? job.runAt : new Date(current.getTime() + backoffMs),
          lockedBy: null,
          lockedAt: null,
          leaseExpiresAt: null,
          lastError: message.slice(0, 500),
        },
      });

      return {
        processed: true,
        jobId: job.id,
        jobType: job.jobType,
        outcome: exhausted ? "FAILED" : "RETRIED",
      };
    }
  }

  private buildTmsClient(apiKey: string): TmsClient {
    return new TmsClient({
      baseUrl: this.tmsBaseUrl,
      apiKey,
      rateLimiter: this.rateLimiter,
      transport: this.transport,
    });
  }

  private async resolveConversationApiKey(
    conversationId: string,
  ): Promise<string> {
    const conv = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: {
        tmsApiKeyCiphertext: true,
        tmsApiKeyIv: true,
        tmsApiKeyAuthTag: true,
        tmsApiKeyVersion: true,
      },
    });
    if (
      !conv.tmsApiKeyCiphertext ||
      !conv.tmsApiKeyIv ||
      !conv.tmsApiKeyAuthTag
    ) {
      throw new Error("Missing encrypted TMS API key on conversation");
    }
    return decryptSecret(
      {
        ciphertext: conv.tmsApiKeyCiphertext,
        iv: conv.tmsApiKeyIv,
        authTag: conv.tmsApiKeyAuthTag,
        keyVersion: conv.tmsApiKeyVersion,
      },
      this.encryptionKey,
    );
  }

  private async dispatchJob(job: ScheduledJob): Promise<void> {
    const payload = (job.payload ?? {}) as Record<string, unknown>;

    if (job.jobType === "SEND_NO_REPLY_REMINDER") {
      if (!job.conversationId) return;
      await this.reminders.sendDueReminderIfEligible(
        job.conversationId,
        this.now(),
      );
      return;
    }

    if (job.jobType === "ESCALATE_NO_REPLY") {
      if (!job.conversationId) return;
      await this.reminders.escalateNoReplyIfEligible(
        job.conversationId,
        this.now(),
      );
      return;
    }

    if (
      job.jobType === "PROCESS_TMS_OPERATION" ||
      job.jobType === "RECONCILE_TMS_OPERATION"
    ) {
      const opId = String(payload.tmsOperationId ?? "");
      if (!opId) {
        throw new Error(`Missing tmsOperationId for job ${job.id}`);
      }
      const op: TmsOperation | null = await this.prisma.tmsOperation.findUnique({
        where: { id: opId },
      });
      if (!op) {
        throw new Error(`TmsOperation ${opId} not found`);
      }
      const ndr = await this.prisma.ndrEvent.findUniqueOrThrow({
        where: { id: op.ndrEventId },
        include: { shipment: true },
      });
      const apiKey = await this.resolveConversationApiKey(op.conversationId);
      const client = this.buildTmsClient(apiKey);
      const res = await this.executor.execute(
        op.id,
        client,
        ndr.shipmentId,
        ndr.shipment.awb,
      );
      if (
        !res.verifiedSucceeded &&
        (res.operation.status === "PENDING" ||
          res.operation.status === "UNKNOWN")
      ) {
        throw new Error(
          `TmsOperation ${op.id} not yet completed (status=${res.operation.status})`,
        );
      }
      return;
    }

    if (job.jobType === "POLL_NDR_FEED") {
      const apiKey = this.defaultTmsApiKey;
      if (!apiKey) {
        throw new Error("TMS_API_KEY not configured for background POLL_NDR_FEED");
      }
      const client = this.buildTmsClient(apiKey);
      await this.poller.pollOpenNdrs(client, apiKey, {
        maxPages: Number(payload.maxPages ?? 10),
        perPage: Number(payload.perPage ?? 50),
        startPage: Number(payload.startPage ?? 1),
      });
      return;
    }
  }
}
