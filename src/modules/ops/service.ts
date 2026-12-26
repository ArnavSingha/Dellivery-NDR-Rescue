import type {
  ConversationStatus,
  LanguageCode,
  NdrReasonCode,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { isTerminalState } from "@/modules/conversation/state-machine";
import { logger } from "@/modules/security/logger";
import type { OpsPrincipal } from "./auth";

export interface InboxFilters {
  awb?: string;
  reasonCode?: NdrReasonCode;
  brandSlug?: string;
  language?: LanguageCode;
  status?: ConversationStatus;
  takeoverOnly?: boolean;
  page?: number;
  perPage?: number;
}

export interface OpsOverviewMetrics {
  totalNdrs: number;
  contactedShipments: number;
  rescueActionsCompleted: number; // Scheduled/Updated in TMS — NOT claimed as physically delivered!
  rtoConfirmed: number;
  optedOutCount: number;
  pendingHumanReviews: number;
  rescueActionRatePct: number;
  medianTimeToResolveMin: number | null;
  totalMeasuredCostInr: number;
  estimatedCostPerRescueInr: number | null;
  targetCostPerRescueInr: number;
  byReason: Array<{ reasonCode: string; count: number }>;
  byLanguage: Array<{ language: string; count: number }>;
  byOutcome: Array<{ outcomeType: string; count: number }>;
  definitions: {
    rescueActionRatePct: string;
    rescueActionsCompleted: string;
    estimatedCostPerRescueInr: string;
  };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1] ?? 0;
  const b = sorted[mid] ?? 0;
  return Number(((a + b) / 2).toFixed(2));
}

export class OpsService {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient, encryptionKey: string) {
    this.prisma = prisma;
    void encryptionKey;
  }

  private enforceBrandScope(
    principal: OpsPrincipal,
    requestedBrandSlug?: string,
  ): string | undefined {
    if (principal.brandSlug) {
      if (requestedBrandSlug && requestedBrandSlug !== principal.brandSlug) {
        throw new Error("FORBIDDEN: Cross-brand access denied");
      }
      return principal.brandSlug;
    }
    return requestedBrandSlug;
  }

  async getOverviewMetrics(
    principal: OpsPrincipal,
  ): Promise<OpsOverviewMetrics> {
    const scopedBrand = this.enforceBrandScope(principal);
    const brandFilter: Prisma.NdrEventWhereInput = scopedBrand
      ? { shipment: { brand: { slug: scopedBrand } } }
      : {};
    const convBrandFilter: Prisma.ConversationWhereInput = scopedBrand
      ? { ndrEvent: { shipment: { brand: { slug: scopedBrand } } } }
      : {};

    const [
      totalNdrs,
      contactedRows,
      outcomes,
      openHandoffs,
      needsReviewOps,
      reasonGroups,
      langGroups,
      outcomeGroups,
      rescuedCosts,
    ] = await Promise.all([
      this.prisma.ndrEvent.count({ where: brandFilter }),
      this.prisma.conversation.findMany({
        where: {
          ...convBrandFilter,
          messages: { some: { direction: "OUTBOUND" } },
        },
        select: {
          totalCostInr: true,
          ndrEvent: { select: { shipmentId: true } },
        },
      }),
      this.prisma.rescueOutcome.findMany({
        where: { conversation: convBrandFilter },
        select: {
          outcomeType: true,
          tmsSynced: true,
          timeToResolveSec: true,
          costInr: true,
          conversation: {
            select: { ndrEvent: { select: { shipmentId: true } } },
          },
        },
      }),
      this.prisma.humanHandoff.count({
        where: { status: "OPEN", conversation: convBrandFilter },
      }),
      this.prisma.tmsOperation.count({
        where: { status: "NEEDS_REVIEW", conversation: convBrandFilter },
      }),
      this.prisma.ndrEvent.groupBy({
        by: ["reasonCode"],
        where: brandFilter,
        _count: { _all: true },
      }),
      this.prisma.conversationState.groupBy({
        by: ["detectedLanguage"],
        where: { conversation: convBrandFilter },
        _count: { _all: true },
      }),
      this.prisma.rescueOutcome.groupBy({
        by: ["outcomeType"],
        where: { conversation: convBrandFilter },
        _count: { _all: true },
      }),
      this.prisma.conversation.aggregate({
        where: convBrandFilter,
        _sum: { totalCostInr: true },
      }),
    ]);

    const contactedShipments = new Set(
      contactedRows.map((r) => r.ndrEvent.shipmentId),
    ).size;

    const rescueOutcomeSet = new Set([
      "REATTEMPT_SCHEDULED",
      "ADDRESS_UPDATED",
      "PREPAID_SWITCHED",
    ]);
    const verifiedRescues = outcomes.filter(
      (o) => o.tmsSynced && rescueOutcomeSet.has(o.outcomeType),
    );
    const rescuedShipmentIds = new Set(
      verifiedRescues.map((o) => o.conversation.ndrEvent.shipmentId),
    );
    const rescueActionsCompleted = rescuedShipmentIds.size;
    const rtoConfirmed = outcomes.filter(
      (o) => o.outcomeType === "RTO_CONFIRMED",
    ).length;
    const optedOutCount = outcomes.filter(
      (o) => o.outcomeType === "OPTED_OUT",
    ).length;

    const resolveMins = verifiedRescues
      .map((o) => o.timeToResolveSec)
      .filter((s): s is number => typeof s === "number")
      .map((s) => Number((s / 60).toFixed(2)));

    const totalMeasuredCostInr = Number(
      (rescuedCosts._sum.totalCostInr ?? 0).toFixed(2),
    );
    const contactedCostSum = contactedRows.reduce(
      (acc, r) => acc + r.totalCostInr,
      0,
    );

    return {
      totalNdrs,
      contactedShipments,
      rescueActionsCompleted,
      rtoConfirmed,
      optedOutCount,
      pendingHumanReviews: openHandoffs + needsReviewOps,
      rescueActionRatePct:
        contactedShipments === 0
          ? 0
          : Math.min(
              100,
              Number(
                ((rescueActionsCompleted / contactedShipments) * 100).toFixed(
                  1,
                ),
              ),
            ),
      medianTimeToResolveMin: median(resolveMins),
      totalMeasuredCostInr,
      estimatedCostPerRescueInr:
        rescueActionsCompleted === 0
          ? null
          : Number((contactedCostSum / rescueActionsCompleted).toFixed(2)),
      targetCostPerRescueInr: 10.0,
      byReason: reasonGroups.map((g) => ({
        reasonCode: g.reasonCode,
        count: g._count._all,
      })),
      byLanguage: langGroups.map((g) => ({
        language: g.detectedLanguage,
        count: g._count._all,
      })),
      byOutcome: outcomeGroups.map((g) => ({
        outcomeType: g.outcomeType,
        count: g._count._all,
      })),
      definitions: {
        rescueActionRatePct:
          "min(100, (unique rescued shipments with synced outcome / unique contactedShipments) * 100)",
        rescueActionsCompleted:
          "Count of unique shipments with a synced REATTEMPT_SCHEDULED, ADDRESS_UPDATED, or PREPAID_SWITCHED outcome (does NOT claim physical delivery)",
        estimatedCostPerRescueInr:
          "All-in measured messaging + LLM cost across all contacted conversations / rescueActionsCompleted (null if 0 rescued)",
      },
    };
  }

  /**
   * Returns strictly PII-masked inbox rows (never exposes encrypted fields or TMS API keys).
   */
  async listInbox(principal: OpsPrincipal, filters: InboxFilters = {}) {
    const brandSlug = this.enforceBrandScope(principal, filters.brandSlug);
    const page = Math.max(1, filters.page ?? 1);
    const perPage = Math.min(100, Math.max(1, filters.perPage ?? 25));

    const where: Prisma.ConversationWhereInput = {
      ...(filters.takeoverOnly ? { humanTakeoverActive: true } : {}),
      ...(filters.status || filters.language
        ? {
            state: {
              ...(filters.status ? { status: filters.status } : {}),
              ...(filters.language
                ? { detectedLanguage: filters.language }
                : {}),
            },
          }
        : {}),
      ndrEvent: {
        ...(filters.reasonCode ? { reasonCode: filters.reasonCode } : {}),
        shipment: {
          ...(filters.awb
            ? { awb: { contains: filters.awb.trim(), mode: "insensitive" } }
            : {}),
          ...(brandSlug ? { brand: { slug: brandSlug } } : {}),
        },
      },
    };

    const [total, rows] = await Promise.all([
      this.prisma.conversation.count({ where }),
      this.prisma.conversation.findMany({
        where,
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          isActive: true,
          source: true,
          humanTakeoverActive: true,
          takenOverBy: true,
          totalCostInr: true,
          startedAt: true,
          resolvedAt: true,
          updatedAt: true,
          state: {
            select: {
              status: true,
              detectedLanguage: true,
              reminderSentCount: true,
              invalidPincodeAttempts: true,
            },
          },
          outcome: {
            select: { outcomeType: true, tmsSynced: true },
          },
          ndrEvent: {
            select: {
              externalNdrId: true,
              reasonCode: true,
              attemptNo: true,
              status: true,
              shipment: {
                select: {
                  awb: true,
                  codAmount: true,
                  itemName: true,
                  addressCity: true,
                  addressPincode: true,
                  brand: { select: { name: true, slug: true } },
                },
              },
            },
          },
          tmsOperations: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { operationType: true, status: true },
          },
        },
      }),
    ]);

    return {
      total,
      page,
      perPage,
      items: rows,
    };
  }

  /**
   * Returns masked conversation detail, message history, timeline, operations, and handoffs.
   * ZERO raw customer PII or encrypted TMS API keys are ever returned.
   */
  async getConversationDetail(principal: OpsPrincipal, conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        isActive: true,
        source: true,
        humanTakeoverActive: true,
        takenOverBy: true,
        takenOverAt: true,
        llmCostInr: true,
        messagingCostInr: true,
        totalCostInr: true,
        startedAt: true,
        resolvedAt: true,
        state: {
          select: {
            status: true,
            version: true,
            detectedLanguage: true,
            languageConfidence: true,
            languageSwitchedCount: true,
            pendingActionType: true,
            proposedDateIst: true,
            proposedSlot: true,
            proposedAddressPincode: true,
            invalidPincodeAttempts: true,
            redirectCount: true,
            noPromiseStrikeCount: true,
            reminderSentCount: true,
            reminderSentAt: true,
            lastCustomerMessageAt: true,
            lastAgentMessageAt: true,
          },
        },
        outcome: {
          select: {
            outcomeType: true,
            tmsSynced: true,
            timeToResolveSec: true,
            costInr: true,
            summary: true,
            createdAt: true,
          },
        },
        messages: {
          orderBy: { sequenceNo: "asc" },
          select: {
            id: true,
            sequenceNo: true,
            direction: true,
            senderType: true,
            language: true,
            maskedContent: true, // Strictly masked PII-safe content only!
            intent: true,
            policyFlags: true,
            estimatedCostInr: true,
            createdAt: true,
          },
        },
        tmsOperations: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            operationType: true,
            endpointPath: true,
            idempotencyKey: true,
            status: true,
            attemptCount: true,
            maxAttempts: true,
            lastHttpStatus: true,
            errorCode: true,
            errorMessageRedacted: true,
            verifiedAt: true,
            history: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        handoffs: {
          orderBy: { openedAt: "desc" },
          select: {
            id: true,
            reason: true,
            status: true,
            priority: true,
            assignedTo: true,
            notes: true,
            openedAt: true,
            resolvedAt: true,
          },
        },
        ndrEvent: {
          select: {
            id: true,
            externalNdrId: true,
            reasonCode: true,
            courierRemark: true,
            attemptNo: true,
            attemptedAt: true,
            status: true,
            shipment: {
              select: {
                id: true,
                awb: true,
                paymentMode: true,
                codAmount: true,
                itemSku: true,
                itemName: true,
                itemQty: true,
                addressCity: true,
                addressPincode: true,
                brand: { select: { name: true, slug: true } },
                timelineEvents: {
                  orderBy: { occurredAt: "asc" },
                  select: {
                    id: true,
                    eventType: true,
                    source: true,
                    occurredAt: true,
                    detailsMasked: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!conv) {
      throw new Error("NOT_FOUND: Conversation not found");
    }
    this.enforceBrandScope(principal, conv.ndrEvent.shipment.brand.slug);
    return conv;
  }

  async takeOverConversation(principal: OpsPrincipal, conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        state: true,
        ndrEvent: { include: { shipment: { include: { brand: true } } } },
      },
    });
    if (!conv) throw new Error("NOT_FOUND: Conversation not found");
    this.enforceBrandScope(principal, conv.ndrEvent.shipment.brand.slug);

    if (conv.humanTakeoverActive) {
      return {
        conversationId,
        humanTakeoverActive: true,
        takenOverBy: conv.takenOverBy ?? principal.operator,
      };
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.conversation.updateMany({
        where: { id: conversationId, humanTakeoverActive: false },
        data: {
          humanTakeoverActive: true,
          takenOverBy: principal.operator,
          takenOverAt: now,
        },
      });

      if (locked.count === 0) {
        const current = await tx.conversation.findUnique({
          where: { id: conversationId },
          select: { takenOverBy: true },
        });
        return {
          alreadyActive: true,
          takenOverBy: current?.takenOverBy ?? principal.operator,
        };
      }

      await tx.scheduledJob.updateMany({
        where: {
          conversationId,
          jobType: { in: ["SEND_NO_REPLY_REMINDER", "ESCALATE_NO_REPLY"] },
          status: "PENDING",
        },
        data: { status: "CANCELLED" },
      });

      await tx.humanHandoff.create({
        data: {
          conversationId,
          reason: "MANUAL_OPS_TAKEOVER",
          status: "IN_PROGRESS",
          priority: 1,
          assignedTo: principal.operator,
          notes: `Taken over by ${principal.operator}`,
        },
      });

      await tx.shipmentTimelineEvent.create({
        data: {
          shipmentId: conv.ndrEvent.shipmentId,
          eventType: "HUMAN_TAKEOVER_LOCKED",
          source: "ops",
          occurredAt: now,
          detailsMasked: { operator: principal.operator, conversationId },
        },
      });

      return { alreadyActive: false, takenOverBy: principal.operator };
    });

    if (!result.alreadyActive) {
      logger.info("ops.takeover.locked", {
        conversationId,
        operator: principal.operator,
      });
    }
    return {
      conversationId,
      humanTakeoverActive: true,
      takenOverBy: result.takenOverBy,
    };
  }

  async releaseToAi(principal: OpsPrincipal, conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        state: true,
        tmsOperations: true,
        ndrEvent: { include: { shipment: { include: { brand: true } } } },
      },
    });
    if (!conv || !conv.state) {
      throw new Error("NOT_FOUND: Conversation not found");
    }
    this.enforceBrandScope(principal, conv.ndrEvent.shipment.brand.slug);

    // Recheck terminal state & opt-out before restoring AI control
    if (isTerminalState(conv.state.status)) {
      throw new Error(
        `CONFLICT: Cannot release terminal conversation (${conv.state.status}) to AI`,
      );
    }

    const optOut = await this.prisma.optOut.findFirst({
      where: {
        OR: [
          { customerPhoneHash: conv.ndrEvent.shipment.customerPhoneHash },
          { awb: conv.ndrEvent.shipment.awb },
        ],
      },
    });
    if (optOut) {
      throw new Error("CONFLICT: Cannot release opted-out shipment to AI");
    }

    // Never release while unresolved TMS operations are still open
    const unresolvedOps = conv.tmsOperations.filter((op) =>
      ["PENDING", "IN_FLIGHT", "UNKNOWN", "NEEDS_REVIEW"].includes(op.status),
    );
    if (unresolvedOps.length > 0) {
      throw new Error(
        `CONFLICT: Reconcile ${unresolvedOps.length} outstanding TMS operation(s) before releasing to AI`,
      );
    }

    const now = new Date();
    const restoredStatus: ConversationStatus =
      conv.state.status === "HUMAN_HANDOFF"
        ? "WAITING_FOR_CUSTOMER"
        : conv.state.status;

    await this.prisma.$transaction([
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: {
          humanTakeoverActive: false,
          takenOverBy: null,
          takenOverAt: null,
        },
      }),
      this.prisma.conversationState.update({
        where: { conversationId },
        data: { status: restoredStatus, version: { increment: 1 } },
      }),
      this.prisma.humanHandoff.updateMany({
        where: {
          conversationId,
          status: { in: ["OPEN", "ASSIGNED", "IN_PROGRESS"] },
        },
        data: { status: "RELEASED_TO_AI", resolvedAt: now },
      }),
      this.prisma.shipmentTimelineEvent.create({
        data: {
          shipmentId: conv.ndrEvent.shipmentId,
          eventType: "HUMAN_TAKEOVER_RELEASED_TO_AI",
          source: "ops",
          occurredAt: now,
          detailsMasked: {
            operator: principal.operator,
            conversationId,
            restoredStatus,
          },
        },
      }),
    ]);

    logger.info("ops.takeover.released", {
      conversationId,
      operator: principal.operator,
      restoredStatus,
    });
    return {
      conversationId,
      humanTakeoverActive: false,
      status: restoredStatus,
    };
  }

  async queueSafeRetry(principal: OpsPrincipal, operationId: string) {
    const op = await this.prisma.tmsOperation.findUnique({
      where: { id: operationId },
      include: { ndrEvent: { include: { shipment: { include: { brand: true } } } } },
    });
    if (!op) throw new Error("NOT_FOUND: Operation not found");
    this.enforceBrandScope(principal, op.ndrEvent.shipment.brand.slug);

    if (op.status === "SUCCEEDED") {
      throw new Error("CONFLICT: Operation already succeeded; retry refused");
    }
    if (op.status === "IN_FLIGHT" || op.status === "UNKNOWN") {
      throw new Error(
        `CONFLICT: Operation is currently ${op.status}; run Reconcile first before retrying`,
      );
    }

    const dedupeKey = `retry-op:${op.id}:${op.attemptCount}`;
    await this.prisma.$transaction([
      this.prisma.tmsOperation.update({
        where: { id: op.id },
        data: { status: "PENDING", nextRetryAt: new Date() },
      }),
      this.prisma.scheduledJob.upsert({
        where: { dedupeKey },
        create: {
          jobType: "PROCESS_TMS_OPERATION",
          status: "PENDING",
          conversationId: op.conversationId,
          dedupeKey,
          payload: { tmsOperationId: op.id },
          runAt: new Date(),
        },
        update: {},
      }),
      this.prisma.shipmentTimelineEvent.create({
        data: {
          shipmentId: op.ndrEvent.shipmentId,
          eventType: "OPS_MANUAL_RETRY_QUEUED",
          source: "ops",
          detailsMasked: {
            operationId: op.id,
            idempotencyKey: op.idempotencyKey,
            operator: principal.operator,
          },
        },
      }),
    ]);

    return { operationId: op.id, idempotencyKey: op.idempotencyKey, queued: true };
  }

  async queueReconcile(principal: OpsPrincipal, operationId: string) {
    const op = await this.prisma.tmsOperation.findUnique({
      where: { id: operationId },
      include: { ndrEvent: { include: { shipment: { include: { brand: true } } } } },
    });
    if (!op) throw new Error("NOT_FOUND: Operation not found");
    this.enforceBrandScope(principal, op.ndrEvent.shipment.brand.slug);

    const dedupeKey = `reconcile-op:${op.id}:${Date.now()}`;
    await this.prisma.$transaction([
      this.prisma.scheduledJob.create({
        data: {
          jobType: "RECONCILE_TMS_OPERATION",
          status: "PENDING",
          conversationId: op.conversationId,
          dedupeKey,
          payload: { tmsOperationId: op.id },
          runAt: new Date(),
        },
      }),
      this.prisma.shipmentTimelineEvent.create({
        data: {
          shipmentId: op.ndrEvent.shipmentId,
          eventType: "OPS_MANUAL_RECONCILE_QUEUED",
          source: "ops",
          detailsMasked: {
            operationId: op.id,
            operator: principal.operator,
          },
        },
      }),
    ]);

    return { operationId: op.id, queued: true };
  }
}
