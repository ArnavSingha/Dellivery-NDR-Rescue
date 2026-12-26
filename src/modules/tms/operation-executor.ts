import {
  Prisma,
  type PrismaClient,
  type TmsOperation,
  type TmsOperationStatus,
  type TmsOperationType,
} from "@prisma/client";
import {
  deserializeEnvelope,
  encryptSecret,
  decryptSecret,
  serializeEnvelope,
  sha256Hex,
} from "@/modules/security/crypto";
import { logger } from "@/modules/security/logger";
import type { TmsClient } from "./client";
import { TmsError } from "./errors";
import type { TmsRawObject } from "./types";

export interface OperationHistoryEntry {
  ts: string;
  from: TmsOperationStatus | "CREATED";
  to: TmsOperationStatus;
  attempt: number;
  httpStatus?: number;
  errorKind?: string;
  note?: string;
}

export interface CreateOperationInput {
  conversationId: string;
  ndrEventId: string;
  shipmentId: string;
  tenantKeyHash: string;
  awb: string;
  operationType: TmsOperationType;
  intentKey: string;
  endpointPath: string;
  payload: Record<string, unknown>;
}

/**
 * Optional verifier callback injected by the caller to confirm whether a
 * GET /v1/shipments/{awb} response genuinely proves a specific write succeeded.
 * Never assume GET shipment proves a write unless verified by real payload data.
 */
export type AmbiguousWriteReconciler = (params: {
  operation: TmsOperation;
  shipmentResponse: TmsRawObject;
}) => "PROVEN_SUCCEEDED" | "PROVEN_NOT_APPLIED" | "INCONCLUSIVE";

export interface ExecutorConfig {
  encryptionKey: string;
  workerId: string;
  leaseDurationMs?: number;
  reconciler?: AmbiguousWriteReconciler;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const normalized: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      normalized[k] = canonicalizeValue(record[k]);
    }
    return normalized;
  }
  return value;
}

function canonicalJson(obj: Record<string, unknown>): string {
  return JSON.stringify(canonicalizeValue(obj));
}

function isPrismaUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  );
}

export function buildDeterministicIdempotencyKey(params: {
  tenantKeyHash: string;
  awb: string;
  ndrEventId: string;
  operationType: TmsOperationType;
  intentKey: string;
  payloadHash: string;
}): string {
  return sha256Hex(
    [
      params.tenantKeyHash,
      params.awb,
      params.ndrEventId,
      params.operationType,
      params.intentKey,
      params.payloadHash,
    ].join(":"),
  ).slice(0, 48);
}

function appendHistory(
  existing: unknown,
  entry: OperationHistoryEntry,
): Prisma.InputJsonValue {
  const arr = Array.isArray(existing) ? existing : [];
  return [...arr, entry] as unknown as Prisma.InputJsonValue;
}

export interface ExecuteOperationResult {
  operation: TmsOperation;
  verifiedSucceeded: boolean;
  wasDuplicateOrAlreadyHandled: boolean;
}

/**
 * Shared idempotent TMS operation executor for eval routes, worker, and Ops UI.
 * Lifecycle: PENDING -> IN_FLIGHT -> SUCCEEDED | FAILED | UNKNOWN | NEEDS_REVIEW
 */
export class TmsOperationExecutor {
  private readonly prisma: PrismaClient;
  private readonly encryptionKey: string;
  private readonly workerId: string;
  private readonly leaseDurationMs: number;
  private readonly reconciler?: AmbiguousWriteReconciler;

  constructor(prisma: PrismaClient, config: ExecutorConfig) {
    this.prisma = prisma;
    this.encryptionKey = config.encryptionKey;
    this.workerId = config.workerId;
    this.leaseDurationMs = config.leaseDurationMs ?? 30_000;
    this.reconciler = config.reconciler;
  }

  /**
   * Persist the authorized operation BEFORE any outbound HTTP request.
   * Unique on (conversationId, intentKey) so duplicate customer intents
   * reuse the exact same operation and Idempotency-Key.
   */
  async createOrGetOperation(
    input: CreateOperationInput,
  ): Promise<{ operation: TmsOperation; created: boolean }> {
    const payloadHash = sha256Hex(canonicalJson(input.payload));
    const idempotencyKey = buildDeterministicIdempotencyKey({
      tenantKeyHash: input.tenantKeyHash,
      awb: input.awb,
      ndrEventId: input.ndrEventId,
      operationType: input.operationType,
      intentKey: input.intentKey,
      payloadHash,
    });

    const existing = await this.prisma.tmsOperation.findUnique({
      where: {
        conversationId_intentKey: {
          conversationId: input.conversationId,
          intentKey: input.intentKey,
        },
      },
    });
    if (existing) {
      return { operation: existing, created: false };
    }

    const encryptedPayload = serializeEnvelope(
      encryptSecret(canonicalJson(input.payload), this.encryptionKey),
    );

    const historyEntry: OperationHistoryEntry = {
      ts: new Date().toISOString(),
      from: "CREATED",
      to: "PENDING",
      attempt: 0,
      note: `Authorized ${input.operationType}`,
    };

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const op = await tx.tmsOperation.create({
          data: {
            conversationId: input.conversationId,
            ndrEventId: input.ndrEventId,
            operationType: input.operationType,
            intentKey: input.intentKey,
            endpointPath: input.endpointPath,
            idempotencyKey,
            payloadHash,
            requestPayloadEnc: encryptedPayload,
            status: "PENDING",
            history: [historyEntry] as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.shipmentTimelineEvent.create({
          data: {
            shipmentId: input.shipmentId,
            eventType: `TMS_OP_PENDING_${input.operationType}`,
            source: "agent",
            detailsMasked: {
              operationId: op.id,
              idempotencyKey,
              operationType: input.operationType,
            },
          },
        });

        return op;
      });
      return { operation: created, created: true };
    } catch (err) {
      if (!isPrismaUniqueConstraintError(err)) {
        throw err;
      }
      // Handle concurrent duplicate insert cleanly by returning the winner
      const raceWinner = await this.prisma.tmsOperation.findUnique({
        where: {
          conversationId_intentKey: {
            conversationId: input.conversationId,
            intentKey: input.intentKey,
          },
        },
      });
      if (raceWinner) {
        return { operation: raceWinner, created: false };
      }
      throw err;
    }
  }

  /**
   * Acquires a DB lease on the operation so two concurrent callers cannot
   * double-execute the same write simultaneously.
   */
  private async acquireLease(operationId: string): Promise<TmsOperation | null> {
    const now = new Date();
    const leaseExpiresAt = new Date(now.getTime() + this.leaseDurationMs);

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "TmsOperation"
        WHERE "id" = ${operationId}
          AND (
            (
              "status" IN ('PENDING', 'UNKNOWN')
              AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" < (${now}::timestamptz AT TIME ZONE 'UTC'))
              AND ("nextRetryAt" IS NULL OR "nextRetryAt" <= (${now}::timestamptz AT TIME ZONE 'UTC'))
            )
            OR (
              "status" = 'IN_FLIGHT'
              AND "leaseExpiresAt" IS NOT NULL
              AND "leaseExpiresAt" < (${now}::timestamptz AT TIME ZONE 'UTC')
            )
          )
        FOR UPDATE SKIP LOCKED
      `;

      if (rows.length === 0) {
        return null;
      }

      const current = await tx.tmsOperation.findUnique({
        where: { id: operationId },
      });
      if (!current) return null;

      const nextAttempt = current.attemptCount + 1;
      return tx.tmsOperation.update({
        where: { id: operationId },
        data: {
          status: "IN_FLIGHT",
          attemptCount: nextAttempt,
          lockedBy: this.workerId,
          lockedAt: now,
          leaseExpiresAt,
          history: appendHistory(current.history, {
            ts: now.toISOString(),
            from: current.status,
            to: "IN_FLIGHT",
            attempt: nextAttempt,
            note: `Leased by ${this.workerId}`,
          }),
        },
      });
    });
  }

  async execute(
    operationId: string,
    client: TmsClient,
    shipmentId: string,
    awb: string,
  ): Promise<ExecuteOperationResult> {
    const current = await this.prisma.tmsOperation.findUnique({
      where: { id: operationId },
    });
    if (!current) {
      throw new Error(`TmsOperation not found: ${operationId}`);
    }

    if (current.status === "SUCCEEDED") {
      return {
        operation: current,
        verifiedSucceeded: true,
        wasDuplicateOrAlreadyHandled: true,
      };
    }

    if (
      current.status === "FAILED" ||
      current.status === "NEEDS_REVIEW"
    ) {
      return {
        operation: current,
        verifiedSucceeded: false,
        wasDuplicateOrAlreadyHandled: true,
      };
    }

    const leased = await this.acquireLease(operationId);
    if (!leased) {
      const latest = await this.prisma.tmsOperation.findUniqueOrThrow({
        where: { id: operationId },
      });
      return {
        operation: latest,
        verifiedSucceeded: latest.status === "SUCCEEDED",
        wasDuplicateOrAlreadyHandled: true,
      };
    }

    // Abort before calling TMS if an ops human has taken over the conversation
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: leased.conversationId },
      select: { humanTakeoverActive: true },
    });
    if (conversation?.humanTakeoverActive) {
      const pauseTime = new Date();
      const paused = await this.prisma.$transaction(async (tx) => {
        const op = await tx.tmsOperation.update({
          where: { id: leased.id },
          data: {
            status: "NEEDS_REVIEW",
            errorMessageRedacted: "Paused: human takeover active",
            lockedBy: null,
            lockedAt: null,
            leaseExpiresAt: null,
            history: appendHistory(leased.history, {
              ts: pauseTime.toISOString(),
              from: "IN_FLIGHT",
              to: "NEEDS_REVIEW",
              attempt: leased.attemptCount,
              note: "Paused: human takeover active",
            }),
          },
        });

        await tx.shipmentTimelineEvent.create({
          data: {
            shipmentId,
            eventType: `TMS_OP_NEEDS_REVIEW_${leased.operationType}`,
            source: "worker",
            detailsMasked: {
              operationId: op.id,
              idempotencyKey: op.idempotencyKey,
              reason: "human_takeover_active",
            },
          },
        });

        return op;
      });

      return {
        operation: paused,
        verifiedSucceeded: false,
        wasDuplicateOrAlreadyHandled: false,
      };
    }

    const payloadJson = decryptSecret(
      deserializeEnvelope(leased.requestPayloadEnc),
      this.encryptionKey,
    );
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;

    try {
      const res = await client.executeWrite(
        leased.endpointPath,
        payload,
        leased.idempotencyKey,
        { allowRetryOnAmbiguous: false },
      );

      const responseEnc = serializeEnvelope(
        encryptSecret(JSON.stringify(res.body), this.encryptionKey),
      );
      const now = new Date();

      const updated = await this.prisma.$transaction(async (tx) => {
        const op = await tx.tmsOperation.update({
          where: { id: leased.id },
          data: {
            status: "SUCCEEDED",
            lastHttpStatus: res.status,
            responseBodyEnc: responseEnc,
            verifiedAt: now,
            lockedBy: null,
            lockedAt: null,
            leaseExpiresAt: null,
            errorCode: null,
            errorMessageRedacted: null,
            history: appendHistory(leased.history, {
              ts: now.toISOString(),
              from: "IN_FLIGHT",
              to: "SUCCEEDED",
              attempt: leased.attemptCount,
              httpStatus: res.status,
              note: "Verified 2xx response from TMS",
            }),
          },
        });

        await tx.shipmentTimelineEvent.create({
          data: {
            shipmentId,
            eventType: `TMS_OP_SUCCEEDED_${leased.operationType}`,
            source: "tms",
            detailsMasked: {
              operationId: op.id,
              idempotencyKey: op.idempotencyKey,
              httpStatus: res.status,
            },
          },
        });

        return op;
      });

      return {
        operation: updated,
        verifiedSucceeded: true,
        wasDuplicateOrAlreadyHandled: false,
      };
    } catch (err) {
      const tmsErr =
        err instanceof TmsError
          ? err
          : new TmsError({
              kind: "NETWORK_ERROR",
              message: "Unexpected error during TMS write",
              retryable: true,
              ambiguous: true,
              cause: err,
            });

      logger.warn("tms.operation.write_error", {
        operationId: leased.id,
        operationType: leased.operationType,
        idempotencyKey: leased.idempotencyKey,
        kind: tmsErr.kind,
        ambiguous: tmsErr.ambiguous,
        httpStatus: tmsErr.httpStatus,
        attempt: leased.attemptCount,
      });

      // Handle ambiguous outcome (e.g., timeout / lost response) via reconciliation
      if (tmsErr.ambiguous) {
        return this.handleAmbiguousOutcome(leased, client, shipmentId, awb, tmsErr);
      }

      const exhausted = leased.attemptCount >= leased.maxAttempts;
      const nextStatus: TmsOperationStatus =
        !tmsErr.retryable || exhausted ? "FAILED" : "PENDING";
      const now = new Date();
      const nextRetryAt =
        nextStatus === "PENDING"
          ? new Date(
              now.getTime() +
                (tmsErr.retryAfterMs ??
                  Math.min(15_000, 500 * Math.pow(2, leased.attemptCount - 1))),
            )
          : null;

      const updated = await this.prisma.$transaction(async (tx) => {
        const op = await tx.tmsOperation.update({
          where: { id: leased.id },
          data: {
            status: nextStatus,
            lastHttpStatus: tmsErr.httpStatus ?? null,
            errorCode: tmsErr.kind,
            errorMessageRedacted: tmsErr.message,
            nextRetryAt,
            lockedBy: null,
            lockedAt: null,
            leaseExpiresAt: null,
            history: appendHistory(leased.history, {
              ts: now.toISOString(),
              from: "IN_FLIGHT",
              to: nextStatus,
              attempt: leased.attemptCount,
              httpStatus: tmsErr.httpStatus,
              errorKind: tmsErr.kind,
            }),
          },
        });

        await tx.shipmentTimelineEvent.create({
          data: {
            shipmentId,
            eventType: `TMS_OP_${nextStatus}_${leased.operationType}`,
            source: "tms",
            detailsMasked: {
              operationId: op.id,
              idempotencyKey: op.idempotencyKey,
              errorKind: tmsErr.kind,
              httpStatus: tmsErr.httpStatus,
            },
          },
        });

        return op;
      });

      return {
        operation: updated,
        verifiedSucceeded: false,
        wasDuplicateOrAlreadyHandled: false,
      };
    }
  }

  private async handleAmbiguousOutcome(
    leased: TmsOperation,
    client: TmsClient,
    shipmentId: string,
    awb: string,
    tmsErr: TmsError,
  ): Promise<ExecuteOperationResult> {
    const now = new Date();

    // First mark UNKNOWN in DB (keeping the lease held during reconciliation)
    let op = await this.prisma.$transaction(async (tx) => {
      const marked = await tx.tmsOperation.update({
        where: { id: leased.id },
        data: {
          status: "UNKNOWN",
          lastHttpStatus: tmsErr.httpStatus ?? null,
          errorCode: tmsErr.kind,
          errorMessageRedacted: tmsErr.message,
          history: appendHistory(leased.history, {
            ts: now.toISOString(),
            from: "IN_FLIGHT",
            to: "UNKNOWN",
            attempt: leased.attemptCount,
            errorKind: tmsErr.kind,
            note: "Ambiguous write outcome; requires reconciliation",
          }),
        },
      });

      await tx.shipmentTimelineEvent.create({
        data: {
          shipmentId,
          eventType: `TMS_OP_UNKNOWN_${leased.operationType}`,
          source: "tms",
          detailsMasked: {
            operationId: marked.id,
            idempotencyKey: marked.idempotencyKey,
            errorKind: tmsErr.kind,
            httpStatus: tmsErr.httpStatus,
          },
        },
      });

      return marked;
    });

    let reviewNote =
      "Outcome inconclusive; held for review with same Idempotency-Key";

    // Only attempt reconciliation when an explicit verifier callback is provided
    // (never assume GET shipment proves a specific write without real evidence).
    if (this.reconciler) {
      try {
        const shipmentResponse = await client.getShipment(awb);
        const verdict = this.reconciler({ operation: op, shipmentResponse });
        const checkTime = new Date();

        if (verdict === "PROVEN_SUCCEEDED") {
          op = await this.prisma.$transaction(async (tx) => {
            const done = await tx.tmsOperation.update({
              where: { id: op.id },
              data: {
                status: "SUCCEEDED",
                verifiedAt: checkTime,
                lockedBy: null,
                lockedAt: null,
                leaseExpiresAt: null,
                responseBodyEnc: serializeEnvelope(
                  encryptSecret(
                    JSON.stringify(shipmentResponse),
                    this.encryptionKey,
                  ),
                ),
                history: appendHistory(op.history, {
                  ts: checkTime.toISOString(),
                  from: "UNKNOWN",
                  to: "SUCCEEDED",
                  attempt: op.attemptCount,
                  note: "Reconciled via verified GET shipment response",
                }),
              },
            });

            await tx.shipmentTimelineEvent.create({
              data: {
                shipmentId,
                eventType: `TMS_OP_RECONCILED_SUCCEEDED_${op.operationType}`,
                source: "worker",
                detailsMasked: {
                  operationId: done.id,
                  idempotencyKey: done.idempotencyKey,
                },
              },
            });

            return done;
          });

          return {
            operation: op,
            verifiedSucceeded: true,
            wasDuplicateOrAlreadyHandled: false,
          };
        }

        if (verdict === "PROVEN_NOT_APPLIED") {
          if (op.attemptCount >= op.maxAttempts) {
            reviewNote =
              "Verified not applied, but max attempts reached; held for review";
          } else {
            op = await this.prisma.$transaction(async (tx) => {
              const queued = await tx.tmsOperation.update({
                where: { id: op.id },
                data: {
                  status: "PENDING",
                  nextRetryAt: checkTime,
                  lockedBy: null,
                  lockedAt: null,
                  leaseExpiresAt: null,
                  history: appendHistory(op.history, {
                    ts: checkTime.toISOString(),
                    from: "UNKNOWN",
                    to: "PENDING",
                    attempt: op.attemptCount,
                    note: "Verified not applied; queued retry with same Idempotency-Key",
                  }),
                },
              });

              await tx.shipmentTimelineEvent.create({
                data: {
                  shipmentId,
                  eventType: `TMS_OP_PENDING_${op.operationType}`,
                  source: "worker",
                  detailsMasked: {
                    operationId: queued.id,
                    idempotencyKey: queued.idempotencyKey,
                    reason: "reconciled_not_applied",
                  },
                },
              });

              return queued;
            });

            return {
              operation: op,
              verifiedSucceeded: false,
              wasDuplicateOrAlreadyHandled: false,
            };
          }
        }
      } catch (reconcileErr) {
        logger.warn("tms.operation.reconcile_failed", {
          operationId: op.id,
          idempotencyKey: op.idempotencyKey,
          err: reconcileErr,
        });
      }
    }

    // Cannot safely prove whether the write applied (or retries exhausted) -> NEEDS_REVIEW
    const reviewTime = new Date();
    op = await this.prisma.$transaction(async (tx) => {
      const flagged = await tx.tmsOperation.update({
        where: { id: op.id },
        data: {
          status: "NEEDS_REVIEW",
          lockedBy: null,
          lockedAt: null,
          leaseExpiresAt: null,
          history: appendHistory(op.history, {
            ts: reviewTime.toISOString(),
            from: "UNKNOWN",
            to: "NEEDS_REVIEW",
            attempt: op.attemptCount,
            note: reviewNote,
          }),
        },
      });

      await tx.shipmentTimelineEvent.create({
        data: {
          shipmentId,
          eventType: `TMS_OP_NEEDS_REVIEW_${op.operationType}`,
          source: "worker",
          detailsMasked: {
            operationId: flagged.id,
            idempotencyKey: flagged.idempotencyKey,
          },
        },
      });

      return flagged;
    });

    return {
      operation: op,
      verifiedSucceeded: false,
      wasDuplicateOrAlreadyHandled: false,
    };
  }
}
