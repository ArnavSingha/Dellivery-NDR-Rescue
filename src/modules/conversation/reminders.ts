import type { PrismaClient } from "@prisma/client";
import { STATIC_TEMPLATES } from "@/modules/language/templates";
import { encryptSecret, serializeEnvelope } from "@/modules/security/crypto";
import { isTerminalState } from "./state-machine";

export interface ReminderConfig {
  encryptionKey: string;
  reminderDelayMinutes?: number;
  escalationDelayMinutes?: number;
  messagingUnitCostInr?: number;
}

export class ReminderService {
  private readonly prisma: PrismaClient;
  private readonly encryptionKey: string;
  private readonly reminderDelayMinutes: number;
  private readonly escalationDelayMinutes: number;
  private readonly messagingUnitCostInr: number;

  constructor(prisma: PrismaClient, config: ReminderConfig) {
    this.prisma = prisma;
    this.encryptionKey = config.encryptionKey;
    this.reminderDelayMinutes = config.reminderDelayMinutes ?? 30;
    this.escalationDelayMinutes = config.escalationDelayMinutes ?? 60;
    this.messagingUnitCostInr = config.messagingUnitCostInr ?? 0.35;
  }

  /**
   * Persists exactly one durable reminder job per conversation (idempotent on dedupeKey).
   */
  async scheduleOneReminder(
    conversationId: string,
    now: Date = new Date(),
  ): Promise<void> {
    const runAt = new Date(
      now.getTime() + this.reminderDelayMinutes * 60_000,
    );
    const dedupeKey = `reminder:${conversationId}`;
    await this.prisma.scheduledJob.upsert({
      where: { dedupeKey },
      create: {
        jobType: "SEND_NO_REPLY_REMINDER",
        status: "PENDING",
        conversationId,
        dedupeKey,
        runAt,
        maxAttempts: 2, // Bounded: never retry reminders indefinitely
      },
      update: {}, // Already exists — do not reset or duplicate
    });
  }

  /**
   * Cancels any pending reminders or no-reply escalations for a conversation.
   * Called on customer response, STOP, human takeover, or terminal state.
   */
  async cancelPendingReminders(conversationId: string): Promise<number> {
    const res = await this.prisma.scheduledJob.updateMany({
      where: {
        conversationId,
        jobType: { in: ["SEND_NO_REPLY_REMINDER", "ESCALATE_NO_REPLY"] },
        status: "PENDING",
      },
      data: { status: "CANCELLED" },
    });
    return res.count;
  }

  /**
   * Executes the single allowed reminder if conversation is still eligible.
   * Enforces max 1 reminder (also enforced by DB CHECK constraint).
   */
  async sendDueReminderIfEligible(
    conversationId: string,
    now: Date = new Date(),
  ): Promise<{ sent: boolean; reason: string; reminderText?: string }> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { state: true, ndrEvent: { include: { shipment: true } } },
    });
    if (!conv || !conv.state) {
      return { sent: false, reason: "CONVERSATION_NOT_FOUND" };
    }
    if (conv.humanTakeoverActive) {
      await this.cancelPendingReminders(conversationId);
      return { sent: false, reason: "HUMAN_TAKEOVER_ACTIVE" };
    }
    if (!conv.isActive || isTerminalState(conv.state.status)) {
      await this.cancelPendingReminders(conversationId);
      return { sent: false, reason: "CONVERSATION_TERMINAL" };
    }
    if (conv.state.reminderSentCount >= 1) {
      return { sent: false, reason: "MAX_REMINDERS_ALREADY_SENT" };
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
      await this.cancelPendingReminders(conversationId);
      return { sent: false, reason: "OPTED_OUT" };
    }

    const lang = conv.state.detectedLanguage;
    const reminderText = STATIC_TEMPLATES.reminder[lang];
    const contentEnc = serializeEnvelope(
      encryptSecret(reminderText, this.encryptionKey),
    );
    const escalationRunAt = new Date(
      now.getTime() + this.escalationDelayMinutes * 60_000,
    );

    const sent = await this.prisma.$transaction(async (tx) => {
      // Serialize reminder insertion against concurrent customer/agent turns on the same conversation.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${conversationId}))`;

      const freshState = await tx.conversationState.findUnique({
        where: { conversationId },
        select: { reminderSentCount: true },
      });
      if (!freshState || freshState.reminderSentCount >= 1) {
        return false;
      }

      const lastMsg = await tx.message.findFirst({
        where: { conversationId },
        orderBy: { sequenceNo: "desc" },
        select: { sequenceNo: true },
      });
      const sequenceNo = (lastMsg?.sequenceNo ?? 0) + 1;

      await tx.message.create({
        data: {
          conversationId,
          sequenceNo,
          direction: "OUTBOUND",
          senderType: "AGENT",
          language: lang,
          contentEnc,
          maskedContent: reminderText,
          intent: "NO_REPLY_REMINDER",
          estimatedCostInr: this.messagingUnitCostInr,
        },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: {
          messagingCostInr: { increment: this.messagingUnitCostInr },
          totalCostInr: { increment: this.messagingUnitCostInr },
        },
      });
      await tx.conversationState.update({
        where: { conversationId },
        data: {
          reminderSentCount: 1,
          reminderSentAt: now,
          lastAgentMessageAt: now,
          version: { increment: 1 },
        },
      });
      await tx.scheduledJob.updateMany({
        where: {
          conversationId,
          jobType: "SEND_NO_REPLY_REMINDER",
          status: "PENDING",
        },
        data: { status: "COMPLETED", completedAt: now },
      });
      await tx.scheduledJob.upsert({
        where: { dedupeKey: `escalate:${conversationId}` },
        create: {
          jobType: "ESCALATE_NO_REPLY",
          status: "PENDING",
          conversationId,
          dedupeKey: `escalate:${conversationId}`,
          runAt: escalationRunAt,
          maxAttempts: 2,
        },
        update: {},
      });
      return true;
    });

    if (!sent) {
      return { sent: false, reason: "ALREADY_SENT" };
    }
    return { sent: true, reason: "SENT", reminderText };
  }

  /**
   * Escalates a non-responsive conversation after its single reminder expires.
   */
  async escalateNoReplyIfEligible(
    conversationId: string,
    now: Date = new Date(),
  ): Promise<{ escalated: boolean; reason: string }> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { state: true, ndrEvent: true },
    });
    if (!conv || !conv.state) {
      return { escalated: false, reason: "CONVERSATION_NOT_FOUND" };
    }
    if (conv.humanTakeoverActive || !conv.isActive || isTerminalState(conv.state.status)) {
      return { escalated: false, reason: "NOT_ELIGIBLE" };
    }
    if (conv.state.lastCustomerMessageAt) {
      return { escalated: false, reason: "CUSTOMER_ALREADY_REPLIED" };
    }

    await this.prisma.$transaction([
      this.prisma.conversationState.update({
        where: { conversationId },
        data: { status: "HUMAN_HANDOFF", version: { increment: 1 } },
      }),
      this.prisma.humanHandoff.create({
        data: {
          conversationId,
          reason: "NO_REPLY_AFTER_REMINDER",
          status: "OPEN",
          priority: 2,
          notes: "No customer reply after single reminder",
        },
      }),
      this.prisma.rescueOutcome.upsert({
        where: { conversationId },
        create: {
          conversationId,
          outcomeType: "NO_REPLY_ESCALATED",
          tmsSynced: false,
          costInr: conv.totalCostInr,
          summary: "Escalated to ops after single reminder with no reply",
        },
        update: {},
      }),
      this.prisma.shipmentTimelineEvent.create({
        data: {
          shipmentId: conv.ndrEvent.shipmentId,
          eventType: "NO_REPLY_ESCALATED_TO_OPS",
          source: "worker",
          detailsMasked: { conversationId },
        },
      }),
      this.prisma.scheduledJob.updateMany({
        where: {
          conversationId,
          jobType: "ESCALATE_NO_REPLY",
          status: "PENDING",
        },
        data: { status: "COMPLETED", completedAt: now },
      }),
    ]);

    return { escalated: true, reason: "ESCALATED" };
  }
}
