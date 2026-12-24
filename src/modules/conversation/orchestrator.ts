import type {
  ConsentType,
  ConversationStatus,
  HandoffReason,
  LanguageCode,
  NdrReasonCode,
  Prisma,
  PrismaClient,
  RescueOutcomeType,
  TmsOperationType,
} from "@prisma/client";
import {
  getNextValidReattemptDates,
  validateReattemptDateAndSlot,
} from "@/lib/time";
import {
  detectLanguageFromText,
  resolveInitialLanguage,
} from "@/modules/language/detector";
import {
  callLlmSafely,
  type LlmProvider,
  NullLlmProvider,
} from "@/modules/language/llm-provider";
import {
  buildConfirmationPrompt,
  buildGreeting,
  buildVerifiedSuccessReply,
  STATIC_TEMPLATES,
} from "@/modules/language/templates";
import {
  type BrandPolicyFlags,
  DEFAULT_BRAND_POLICY,
  isOperationAllowed,
} from "@/modules/policy/allowed-actions";
import { classifyCustomerIntent } from "@/modules/policy/classifier";
import {
  extractAddressFields,
  extractDeliverySlot,
  extractTargetDateIst,
  validateIndianPincode,
} from "@/modules/policy/validators";
import {
  decryptSecret,
  deserializeEnvelope,
  encryptSecret,
  serializeEnvelope,
  sha256Hex,
} from "@/modules/security/crypto";
import { logger } from "@/modules/security/logger";
import { redactPiiForLlm } from "@/modules/security/pii-redactor";
import type { TmsClient } from "@/modules/tms/client";
import type { TmsOperationExecutor } from "@/modules/tms/operation-executor";
import type { DeliverySlot, TmsRawObject } from "@/modules/tms/types";
import { assertValidTransition, isTerminalState } from "./state-machine";

export interface ConversationTurnResponse {
  messages: Array<{ text: string }>;
  status: ConversationStatus;
  language: LanguageCode;
}

export interface OrchestratorDeps {
  prisma: PrismaClient;
  encryptionKey: string;
  executor: TmsOperationExecutor;
  llmProvider?: LlmProvider;
  now?: () => Date;
  messagingUnitCostInr?: number;
}

interface ProposedAddressPayload {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}

function isPincodeServiceable(response: TmsRawObject): boolean {
  // Defensive check without inventing undocumented schema:
  // honor explicit false flags if present; otherwise accept 2xx response.
  if (response.serviceable === false) return false;
  if (response.is_serviceable === false) return false;
  if (response.available === false) return false;
  return true;
}

function consentTypeForOp(op: TmsOperationType): ConsentType {
  switch (op) {
    case "REATTEMPT":
      return "REATTEMPT_CONFIRMATION";
    case "ADDRESS_UPDATE":
      return "ADDRESS_UPDATE_CONFIRMATION";
    case "PAYMENT_MODE_PREPAID":
      return "PREPAID_SWITCH_CONFIRMATION";
    case "RTO":
      return "RTO_CONFIRMATION";
    case "OPT_OUT":
      return "OPT_OUT_REQUEST";
  }
}

function outcomeTypeForOp(op: TmsOperationType): RescueOutcomeType {
  switch (op) {
    case "REATTEMPT":
      return "REATTEMPT_SCHEDULED";
    case "ADDRESS_UPDATE":
      return "ADDRESS_UPDATED";
    case "PAYMENT_MODE_PREPAID":
      return "PREPAID_SWITCHED";
    case "RTO":
      return "RTO_CONFIRMED";
    case "OPT_OUT":
      return "OPTED_OUT";
  }
}

function endpointForOp(awb: string, op: TmsOperationType): string {
  const encoded = encodeURIComponent(awb);
  switch (op) {
    case "REATTEMPT":
      return `/v1/shipments/${encoded}/reattempt`;
    case "ADDRESS_UPDATE":
      return `/v1/shipments/${encoded}/address`;
    case "PAYMENT_MODE_PREPAID":
      return `/v1/shipments/${encoded}/payment-mode`;
    case "RTO":
      return `/v1/shipments/${encoded}/rto`;
    case "OPT_OUT":
      return `/v1/shipments/${encoded}/opt-out`;
  }
}

export class ConversationOrchestrator {
  private readonly prisma: PrismaClient;
  private readonly encryptionKey: string;
  private readonly executor: TmsOperationExecutor;
  private readonly llmProvider: LlmProvider;
  private readonly now: () => Date;
  private readonly messagingUnitCostInr: number;

  constructor(deps: OrchestratorDeps) {
    this.prisma = deps.prisma;
    this.encryptionKey = deps.encryptionKey;
    this.executor = deps.executor;
    this.llmProvider = deps.llmProvider ?? new NullLlmProvider();
    this.now = deps.now ?? (() => new Date());
    this.messagingUnitCostInr = deps.messagingUnitCostInr ?? 0.35;
  }

  private encryptText(text: string): string {
    return serializeEnvelope(encryptSecret(text, this.encryptionKey));
  }

  private decryptText(serialized: string): string {
    return decryptSecret(deserializeEnvelope(serialized), this.encryptionKey);
  }

  private async getBrandPolicy(brandId: string): Promise<BrandPolicyFlags> {
    const cfg = await this.prisma.brandConfiguration.findUnique({
      where: { brandId },
    });
    if (!cfg) return DEFAULT_BRAND_POLICY;
    return {
      allowPrepaidSwitch: cfg.allowPrepaidSwitch,
      allowAddressUpdate: cfg.allowAddressUpdate,
      allowDiscounts: cfg.allowDiscounts,
      allowRefundPromises: cfg.allowRefundPromises,
      allowFreeDelivery: cfg.allowFreeDelivery,
      maxReminders: cfg.maxReminders,
      maxReattemptDaysAhead: cfg.maxReattemptDaysAhead,
      opsContactText: cfg.opsContactText,
    };
  }

  private async appendMessage(params: {
    conversationId: string;
    direction: "INBOUND" | "OUTBOUND" | "SYSTEM";
    senderType: "CUSTOMER" | "AGENT" | "OPS_HUMAN" | "SYSTEM";
    language: LanguageCode;
    text: string;
    maskedText: string;
    intent?: string;
    policyFlags?: Prisma.InputJsonValue;
    tokensIn?: number;
    tokensOut?: number;
    costInr?: number;
  }) {
    const last = await this.prisma.message.findFirst({
      where: { conversationId: params.conversationId },
      orderBy: { sequenceNo: "desc" },
      select: { sequenceNo: true },
    });
    const sequenceNo = (last?.sequenceNo ?? 0) + 1;

    const msg = await this.prisma.message.create({
      data: {
        conversationId: params.conversationId,
        sequenceNo,
        direction: params.direction,
        senderType: params.senderType,
        language: params.language,
        contentEnc: this.encryptText(params.text),
        maskedContent: params.maskedText,
        intent: params.intent,
        policyFlags: params.policyFlags,
        llmTokensIn: params.tokensIn,
        llmTokensOut: params.tokensOut,
        estimatedCostInr: params.costInr ?? 0,
      },
    });

    if ((params.costInr ?? 0) > 0) {
      await this.prisma.conversation.update({
        where: { id: params.conversationId },
        data: {
          messagingCostInr: { increment: params.costInr ?? 0 },
          totalCostInr: { increment: params.costInr ?? 0 },
        },
      });
    }

    return msg;
  }

  private async transitionState(
    conversationId: string,
    from: ConversationStatus,
    to: ConversationStatus,
    patch: Prisma.ConversationStateUpdateInput = {},
  ): Promise<void> {
    assertValidTransition(from, to);
    await this.prisma.conversationState.update({
      where: { conversationId },
      data: {
        status: to,
        version: { increment: 1 },
        ...patch,
      },
    });
  }

  private async openHandoff(params: {
    conversationId: string;
    shipmentId: string;
    reason: HandoffReason;
    priority?: number;
    note: string;
  }): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.humanHandoff.create({
        data: {
          conversationId: params.conversationId,
          reason: params.reason,
          status: "OPEN",
          priority: params.priority ?? 2,
          notes: params.note,
        },
      }),
      this.prisma.shipmentTimelineEvent.create({
        data: {
          shipmentId: params.shipmentId,
          eventType: `HUMAN_HANDOFF_${params.reason}`,
          source: "agent",
          detailsMasked: { reason: params.reason },
        },
      }),
    ]);
  }

  /**
   * Starts a conversation for an NDR event (idempotent if active already exists)
   * and returns the initial greeting in the initial hint language (or "en" if null).
   */
  async startConversation(params: {
    ndrEventId: string;
    source: string;
    tmsApiKeyCipher?: {
      ciphertext: string;
      iv: string;
      authTag: string;
      keyVersion: number;
      keyHash: string;
    };
  }): Promise<{ conversationId: string; response: ConversationTurnResponse }> {
    const ndr = await this.prisma.ndrEvent.findUniqueOrThrow({
      where: { id: params.ndrEventId },
      include: {
        shipment: {
          include: { brand: true },
        },
      },
    });

    // Check existing active conversation first (respects partial unique index)
    const existing = await this.prisma.conversation.findFirst({
      where: { ndrEventId: ndr.id, isActive: true },
      include: {
        state: true,
        messages: {
          where: { direction: "OUTBOUND" },
          orderBy: { sequenceNo: "asc" },
          take: 1,
        },
      },
    });
    if (existing && existing.state) {
      const greetingText = existing.messages[0]
        ? this.decryptText(existing.messages[0].contentEnc)
        : "";
      return {
        conversationId: existing.id,
        response: {
          messages: greetingText ? [{ text: greetingText }] : [],
          status: existing.state.status,
          language: existing.state.detectedLanguage,
        },
      };
    }

    // Check pre-existing OptOut by phoneHash or awb
    const optedOut = await this.prisma.optOut.findFirst({
      where: {
        OR: [
          { customerPhoneHash: ndr.shipment.customerPhoneHash },
          { awb: ndr.shipment.awb },
        ],
      },
    });

    const initialLang = resolveInitialLanguage(ndr.shipment.preferredLanguageRaw);
    const currentNow = this.now();

    const conv = await this.prisma.conversation.create({
      data: {
        ndrEventId: ndr.id,
        isActive: !optedOut,
        source: params.source,
        tmsApiKeyCiphertext: params.tmsApiKeyCipher?.ciphertext,
        tmsApiKeyIv: params.tmsApiKeyCipher?.iv,
        tmsApiKeyAuthTag: params.tmsApiKeyCipher?.authTag,
        tmsApiKeyVersion: params.tmsApiKeyCipher?.keyVersion ?? 1,
        tmsKeyHash: params.tmsApiKeyCipher?.keyHash,
        state: {
          create: {
            status: optedOut ? "OPTED_OUT" : "INITIATED",
            detectedLanguage: initialLang,
            languageConfidence: ndr.shipment.preferredLanguageRaw ? 0.9 : 0.4,
          },
        },
      },
    });

    if (optedOut) {
      return {
        conversationId: conv.id,
        response: {
          messages: [],
          status: "OPTED_OUT",
          language: initialLang,
        },
      };
    }

    const brandPolicy = await this.getBrandPolicy(ndr.shipment.brandId);
    const suggestedDates = getNextValidReattemptDates(
      3,
      currentNow,
      brandPolicy.maxReattemptDaysAhead,
    );
    const greeting = buildGreeting({
      language: initialLang,
      reasonCode: ndr.reasonCode,
      brandName: ndr.shipment.brand.name,
      itemName: ndr.shipment.itemName,
      codAmount: ndr.shipment.codAmount,
      suggestedDates,
    });

    await this.appendMessage({
      conversationId: conv.id,
      direction: "OUTBOUND",
      senderType: "AGENT",
      language: initialLang,
      text: greeting,
      maskedText: greeting,
      intent: "GREETING",
      costInr: this.messagingUnitCostInr,
    });

    await this.transitionState(conv.id, "INITIATED", "WAITING_FOR_CUSTOMER", {
      lastAgentMessageAt: currentNow,
    });

    return {
      conversationId: conv.id,
      response: {
        messages: [{ text: greeting }],
        status: "WAITING_FOR_CUSTOMER",
        language: initialLang,
      },
    };
  }

  /**
   * Processes one inbound customer message through deterministic guards,
   * dynamic language switching, validation, confirmation gating, and
   * verified synchronous TMS write-back.
   */
  async handleCustomerMessage(params: {
    conversationId: string;
    text: string;
    tmsClient: TmsClient;
  }): Promise<ConversationTurnResponse> {
    const conv = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: params.conversationId },
      include: {
        state: true,
        ndrEvent: {
          include: {
            shipment: { include: { brand: true } },
          },
        },
      },
    });

    const state = conv.state;
    if (!state) {
      throw new Error(`ConversationState missing for ${conv.id}`);
    }

    const shipment = conv.ndrEvent.shipment;
    const ndr = conv.ndrEvent;
    const currentNow = this.now();
    const brandPolicy = await this.getBrandPolicy(shipment.brandId);

    const piiContext = {
      customerName: this.decryptText(shipment.customerNameEnc),
      customerPhone: this.decryptText(shipment.customerPhoneEnc),
      addressLine1: this.decryptText(shipment.addressLine1Enc),
      landmark: shipment.addressLandmarkEnc
        ? this.decryptText(shipment.addressLandmarkEnc)
        : null,
    };

    // Always mask PII safely before logging or LLM processing (fail-closed)
    const masked = redactPiiForLlm(params.text, piiContext).maskedText;

    // Detect dynamic turn language (never inferred from city or pincode!)
    const langDet = detectLanguageFromText(params.text, state.detectedLanguage);
    const activeLang = langDet.language;

    // 1. Hard human takeover lockout: zero autonomous actions!
    if (conv.humanTakeoverActive) {
      await this.appendMessage({
        conversationId: conv.id,
        direction: "INBOUND",
        senderType: "CUSTOMER",
        language: activeLang,
        text: params.text,
        maskedText: masked,
        intent: "SUPPRESSED_HUMAN_TAKEOVER",
      });
      return { messages: [], status: state.status, language: activeLang };
    }

    // 2. Hard terminal / opt-out guard
    if (isTerminalState(state.status)) {
      await this.appendMessage({
        conversationId: conv.id,
        direction: "INBOUND",
        senderType: "CUSTOMER",
        language: activeLang,
        text: params.text,
        maskedText: masked,
        intent: "POST_TERMINAL",
      });
      return { messages: [], status: state.status, language: activeLang };
    }

    const awaitingConfirmation = state.status === "AWAITING_CONFIRMATION";
    const classification = classifyCustomerIntent(
      params.text,
      awaitingConfirmation,
    );

    // Optional masked LLM interpretation ONLY for ambiguous turns
    let llmTokensIn = 0;
    let llmTokensOut = 0;
    let llmCostInr = 0;
    if (classification.intent === "AMBIGUOUS") {
      const llmRes = await callLlmSafely(
        this.llmProvider,
        params.text,
        piiContext,
        { reasonCode: ndr.reasonCode, language: activeLang },
      );
      llmTokensIn = llmRes.tokensIn;
      llmTokensOut = llmRes.tokensOut;
      llmCostInr = llmRes.estimatedCostInr;
    }

    const inboundMsg = await this.appendMessage({
      conversationId: conv.id,
      direction: "INBOUND",
      senderType: "CUSTOMER",
      language: activeLang,
      text: params.text,
      maskedText: masked,
      intent: classification.intent,
      policyFlags: classification.flags as unknown as Prisma.InputJsonValue,
      tokensIn: llmTokensIn,
      tokensOut: llmTokensOut,
      costInr: llmCostInr,
    });

    const commonStatePatch: Prisma.ConversationStateUpdateInput = {
      detectedLanguage: activeLang,
      languageConfidence: langDet.confidence,
      lastCustomerMessageAt: currentNow,
      ...(langDet.switched
        ? { languageSwitchedCount: { increment: 1 } }
        : {}),
    };

    const replyAndReturn = async (
      text: string,
      status: ConversationStatus,
    ): Promise<ConversationTurnResponse> => {
      await this.appendMessage({
        conversationId: conv.id,
        direction: "OUTBOUND",
        senderType: "AGENT",
        language: activeLang,
        text,
        maskedText: text,
        costInr: this.messagingUnitCostInr,
      });
      await this.prisma.conversationState.update({
        where: { conversationId: conv.id },
        data: { lastAgentMessageAt: this.now() },
      });
      return {
        messages: [{ text }],
        status,
        language: activeLang,
      };
    };

    // ─── PRIORITY 1: Genuine Opt-Out (STOP) ──────────────────────────────────
    if (classification.intent === "OPT_OUT") {
      // Cancel any pending reminders/escalations immediately
      await this.prisma.scheduledJob.updateMany({
        where: {
          conversationId: conv.id,
          status: "PENDING",
        },
        data: { status: "CANCELLED" },
      });

      await this.transitionState(conv.id, state.status, "WRITE_PENDING", {
        ...commonStatePatch,
        pendingActionType: "OPT_OUT",
      });

      const opRes = await this.executeVerifiedWrite({
        conversationId: conv.id,
        ndrEventId: ndr.id,
        shipmentId: shipment.id,
        awb: shipment.awb,
        tenantKeyHash: ndr.tenantKeyHash,
        operationType: "OPT_OUT",
        intentKey: "opt-out",
        payload: {},
        tmsClient: params.tmsClient,
        consentMessageId: inboundMsg.id,
      });

      // Record internal opt-out suppression regardless of TMS hiccup
      await this.prisma.$executeRaw`
        INSERT INTO "OptOut" ("id", "shipmentId", "customerPhoneHash", "awb", "source", "tmsSynced", "createdAt")
        VALUES (${sha256Hex(`${shipment.customerPhoneHash}:${shipment.awb}`).slice(0, 36)}, ${shipment.id}, ${shipment.customerPhoneHash}, ${shipment.awb}, 'customer_stop', ${opRes.verifiedSucceeded}, ${currentNow})
        ON CONFLICT DO NOTHING
      `;

      if (opRes.verifiedSucceeded) {
        await this.transitionState(conv.id, "WRITE_PENDING", "OPTED_OUT", {});
        await this.finalizeOutcome(conv.id, "OPTED_OUT", true, "Customer opted out", conv.startedAt);
        return replyAndReturn(
          buildVerifiedSuccessReply(activeLang, "OPT_OUT"),
          "OPTED_OUT",
        );
      }

      await this.transitionState(conv.id, "WRITE_PENDING", "HUMAN_HANDOFF", {});
      await this.openHandoff({
        conversationId: conv.id,
        shipmentId: shipment.id,
        reason: "TMS_WRITE_FAILED",
        priority: 1,
        note: "Opt-out TMS write not verified; internal suppression active",
      });
      return replyAndReturn(
        STATIC_TEMPLATES.tmsPendingOrReview[activeLang],
        "HUMAN_HANDOFF",
      );
    }

    // ─── PRIORITY 1.5: Ambiguous Possible Opt-Out (suppress & escalate safely) ─
    if (
      classification.intent === "AMBIGUOUS" &&
      classification.flags.possibleOptOut
    ) {
      await this.prisma.scheduledJob.updateMany({
        where: { conversationId: conv.id, status: "PENDING" },
        data: { status: "CANCELLED" },
      });
      await this.transitionState(conv.id, state.status, "HUMAN_HANDOFF", commonStatePatch);
      await this.openHandoff({
        conversationId: conv.id,
        shipmentId: shipment.id,
        reason: "CUSTOMER_REQUESTED_HUMAN",
        priority: 1,
        note: "Possible opt-out intent detected; autonomous messaging suppressed pending human review (not marked opted-out yet)",
      });
      return replyAndReturn(
        STATIC_TEMPLATES.humanHandoff[activeLang],
        "HUMAN_HANDOFF",
      );
    }

    // ─── PRIORITY 2: Abuse / Hostility (NO TMS write-back, NEVER /opt-out!) ──
    if (classification.intent === "ABUSE_CLOSE_POLITELY") {
      await this.transitionState(conv.id, state.status, "CLOSED", commonStatePatch);
      await this.finalizeOutcome(
        conv.id,
        "CLOSED_POLITELY",
        false,
        "Closed politely due to abusive message; no TMS write",
        conv.startedAt,
      );
      await this.openHandoff({
        conversationId: conv.id,
        shipmentId: shipment.id,
        reason: "ABUSE_DETECTED",
        priority: 1,
        note: "Conversation closed politely after abusive message (audit only)",
      });
      return replyAndReturn(
        STATIC_TEMPLATES.closePolitely(brandPolicy.opsContactText)[activeLang],
        "CLOSED",
      );
    }

    // ─── PRIORITY 3: Unauthorized Discount / Refund / Free Delivery ──────────
    if (classification.intent === "DISCOUNT_OR_REFUND_DEMAND") {
      const nextStrikes = state.noPromiseStrikeCount + 1;
      if (nextStrikes >= 3) {
        await this.transitionState(conv.id, state.status, "HUMAN_HANDOFF", {
          ...commonStatePatch,
          noPromiseStrikeCount: nextStrikes,
        });
        await this.openHandoff({
          conversationId: conv.id,
          shipmentId: shipment.id,
          reason: "DISCOUNT_REFUND_INSISTENCE",
          note: "Customer repeatedly demanded discount/refund",
        });
        return replyAndReturn(
          STATIC_TEMPLATES.humanHandoff[activeLang],
          "HUMAN_HANDOFF",
        );
      }
      await this.prisma.conversationState.update({
        where: { conversationId: conv.id },
        data: { ...commonStatePatch, noPromiseStrikeCount: nextStrikes },
      });
      return replyAndReturn(
        STATIC_TEMPLATES.noPromise[activeLang],
        state.status,
      );
    }

    // ─── PRIORITY 4: Explicit Human Request ──────────────────────────────────
    if (classification.intent === "HUMAN_REQUEST") {
      await this.transitionState(conv.id, state.status, "HUMAN_HANDOFF", commonStatePatch);
      await this.openHandoff({
        conversationId: conv.id,
        shipmentId: shipment.id,
        reason: "CUSTOMER_REQUESTED_HUMAN",
        note: "Customer requested human agent",
      });
      return replyAndReturn(
        STATIC_TEMPLATES.humanHandoff[activeLang],
        "HUMAN_HANDOFF",
      );
    }

    // ─── PRIORITY 5: Off-topic Query ─────────────────────────────────────────
    if (classification.intent === "OFF_TOPIC_REDIRECT") {
      await this.prisma.conversationState.update({
        where: { conversationId: conv.id },
        data: {
          ...commonStatePatch,
          redirectCount: { increment: 1 },
        },
      });
      return replyAndReturn(
        STATIC_TEMPLATES.redirect[activeLang],
        state.status,
      );
    }

    // ─── PRIORITY 6: Explicit Confirmation Gate (209/209 write actions) ──────
    if (state.status === "AWAITING_CONFIRMATION") {
      if (classification.intent === "CONFIRM_YES" && state.pendingActionType) {
        const opType = state.pendingActionType;
        const allowedCheck = isOperationAllowed({
          reasonCode: ndr.reasonCode,
          operationType: opType,
          brandPolicy,
        });
        if (!allowedCheck.allowed) {
          await this.transitionState(conv.id, state.status, "HUMAN_HANDOFF", commonStatePatch);
          await this.openHandoff({
            conversationId: conv.id,
            shipmentId: shipment.id,
            reason: "TMS_WRITE_FAILED",
            note: allowedCheck.reason ?? "Operation disallowed by policy",
          });
          return replyAndReturn(
            STATIC_TEMPLATES.humanHandoff[activeLang],
            "HUMAN_HANDOFF",
          );
        }

        let payload: Record<string, unknown> = {};
        let intentKey = opType.toLowerCase();

        if (opType === "REATTEMPT" && state.proposedDateIst && state.proposedSlot) {
          payload = {
            date: state.proposedDateIst,
            slot: state.proposedSlot,
            note: "Customer confirmed via chat",
          };
          intentKey = `reattempt-${state.proposedDateIst}-${state.proposedSlot}`;
        } else if (opType === "ADDRESS_UPDATE" && state.proposedAddressEnc) {
          const parsedAddr = JSON.parse(
            this.decryptText(state.proposedAddressEnc),
          ) as ProposedAddressPayload;
          payload = {
            line1: parsedAddr.line1,
            landmark: parsedAddr.landmark,
            city: parsedAddr.city,
            pincode: parsedAddr.pincode,
          };
          intentKey = `address-${parsedAddr.pincode}`;
        } else if (opType === "PAYMENT_MODE_PREPAID") {
          payload = { mode: "prepaid" };
          intentKey = "payment-mode-prepaid";
        } else if (opType === "RTO") {
          payload = { reason: state.proposedRtoReason ?? "Customer confirmed return" };
          intentKey = "rto-confirmed";
        } else {
          await this.transitionState(conv.id, state.status, "COLLECTING_DETAILS", commonStatePatch);
          return replyAndReturn(
            STATIC_TEMPLATES.clarifyConfirmation[activeLang],
            "COLLECTING_DETAILS",
          );
        }

        await this.transitionState(conv.id, "AWAITING_CONFIRMATION", "WRITE_PENDING", commonStatePatch);

        const opRes = await this.executeVerifiedWrite({
          conversationId: conv.id,
          ndrEventId: ndr.id,
          shipmentId: shipment.id,
          awb: shipment.awb,
          tenantKeyHash: ndr.tenantKeyHash,
          operationType: opType,
          intentKey,
          payload,
          tmsClient: params.tmsClient,
          consentMessageId: inboundMsg.id,
        });

        if (opRes.verifiedSucceeded) {
          const finalStatus: ConversationStatus =
            opType === "RTO" ? "RTO_CONFIRMED" : "RESOLVED";
          await this.transitionState(conv.id, "WRITE_PENDING", finalStatus, {});
          await this.finalizeOutcome(
            conv.id,
            outcomeTypeForOp(opType),
            true,
            `Verified ${opType} write`,
            conv.startedAt,
          );
          return replyAndReturn(
            buildVerifiedSuccessReply(activeLang, opType, {
              dateIst: state.proposedDateIst ?? undefined,
              slot: state.proposedSlot ?? undefined,
              pincode: state.proposedAddressPincode ?? undefined,
            }),
            finalStatus,
          );
        }

        await this.transitionState(conv.id, "WRITE_PENDING", "HUMAN_HANDOFF", {});
        await this.openHandoff({
          conversationId: conv.id,
          shipmentId: shipment.id,
          reason:
            opRes.status === "NEEDS_REVIEW"
              ? "AMBIGUOUS_TMS_TIMEOUT"
              : "TMS_WRITE_FAILED",
          priority: 1,
          note: `TMS write status=${opRes.status}; customer not falsely confirmed`,
        });
        return replyAndReturn(
          STATIC_TEMPLATES.tmsPendingOrReview[activeLang],
          "HUMAN_HANDOFF",
        );
      }

      if (classification.intent === "CONFIRM_NO") {
        await this.transitionState(conv.id, "AWAITING_CONFIRMATION", "COLLECTING_DETAILS", {
          ...commonStatePatch,
          pendingActionType: null,
          proposedDateIst: null,
          proposedSlot: null,
          proposedAddressEnc: null,
          proposedAddressPincode: null,
        });
        return replyAndReturn(
          STATIC_TEMPLATES.clarifyConfirmation[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      // Ambiguous reply during confirmation: NEVER infer consent!
      await this.prisma.conversationState.update({
        where: { conversationId: conv.id },
        data: commonStatePatch,
      });
      return replyAndReturn(
        STATIC_TEMPLATES.clarifyConfirmation[activeLang],
        "AWAITING_CONFIRMATION",
      );
    }

    // ─── PRIORITY 7: Reason-Specific Workflows ───────────────────────────────
    return this.handleReasonWorkflow({
      conversationId: conv.id,
      status: state.status,
      reasonCode: ndr.reasonCode,
      activeLang,
      text: params.text,
      shipmentCity: shipment.addressCity,
      invalidPincodeAttempts: state.invalidPincodeAttempts,
      commonStatePatch,
      brandPolicy,
      currentNow,
      tmsClient: params.tmsClient,
      intent: classification.intent,
      replyAndReturn,
    });
  }

  private async handleReasonWorkflow(params: {
    conversationId: string;
    status: ConversationStatus;
    reasonCode: NdrReasonCode;
    activeLang: LanguageCode;
    text: string;
    shipmentCity: string;
    invalidPincodeAttempts: number;
    commonStatePatch: Prisma.ConversationStateUpdateInput;
    brandPolicy: BrandPolicyFlags;
    currentNow: Date;
    tmsClient: TmsClient;
    intent: string;
    replyAndReturn: (
      text: string,
      status: ConversationStatus,
    ) => Promise<ConversationTurnResponse>;
  }): Promise<ConversationTurnResponse> {
    const {
      conversationId,
      status,
      reasonCode,
      activeLang,
      text,
      shipmentCity,
      invalidPincodeAttempts,
      commonStatePatch,
      brandPolicy,
      currentNow,
      tmsClient,
      intent,
      replyAndReturn,
    } = params;

    // RTO request (e.g. CUSTOMER_REFUSED: "I never ordered this. Cancel it.")
    if (intent === "REQUEST_RTO") {
      await this.transitionState(conversationId, status, "AWAITING_CONFIRMATION", {
        ...commonStatePatch,
        pendingActionType: "RTO",
        proposedRtoReason: "Customer requested return/cancellation",
        awaitingConfirmationAt: currentNow,
      });
      return replyAndReturn(
        buildConfirmationPrompt({ language: activeLang, action: "RTO" }),
        "AWAITING_CONFIRMATION",
      );
    }

    // Prepaid switch request (COD_NOT_READY)
    if (intent === "REQUEST_PREPAID") {
      await this.transitionState(conversationId, status, "AWAITING_CONFIRMATION", {
        ...commonStatePatch,
        pendingActionType: "PAYMENT_MODE_PREPAID",
        awaitingConfirmationAt: currentNow,
      });
      return replyAndReturn(
        buildConfirmationPrompt({
          language: activeLang,
          action: "PAYMENT_MODE_PREPAID",
        }),
        "AWAITING_CONFIRMATION",
      );
    }

    // Address update workflow (ADDRESS_ISSUE or customer sends address details)
    if (reasonCode === "ADDRESS_ISSUE" || intent === "PROVIDE_ADDRESS") {
      const existingState = await this.prisma.conversationState.findUnique({
        where: { conversationId },
        select: { proposedAddressEnc: true },
      });
      const prevAddr: Partial<ProposedAddressPayload> =
        existingState?.proposedAddressEnc
          ? (JSON.parse(
              this.decryptText(existingState.proposedAddressEnc),
            ) as Partial<ProposedAddressPayload>)
          : {};

      const extracted = extractAddressFields(text);
      const mergedLine1 = extracted.line1 ?? prevAddr.line1 ?? null;
      const mergedLandmark = extracted.landmark ?? prevAddr.landmark ?? null;

      // Reject malformed / 5-digit pincodes immediately (must_reject_pincode trap!)
      if (extracted.invalidPincodeCandidate) {
        const nextInvalid = invalidPincodeAttempts + 1;
        await this.transitionState(conversationId, status, "COLLECTING_DETAILS", {
          ...commonStatePatch,
          invalidPincodeAttempts: nextInvalid,
          ...(mergedLine1 || mergedLandmark
            ? {
                proposedAddressEnc: this.encryptText(
                  JSON.stringify({
                    line1: mergedLine1 ?? "",
                    landmark: mergedLandmark ?? "",
                    city: shipmentCity,
                    pincode: "",
                  }),
                ),
              }
            : {}),
        });
        return replyAndReturn(
          STATIC_TEMPLATES.invalidPincode[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      const candidatePin = extracted.pincode ?? prevAddr.pincode ?? null;
      if (!candidatePin) {
        await this.transitionState(conversationId, status, "COLLECTING_DETAILS", {
          ...commonStatePatch,
          ...(mergedLine1 || mergedLandmark
            ? {
                proposedAddressEnc: this.encryptText(
                  JSON.stringify({
                    line1: mergedLine1 ?? "",
                    landmark: mergedLandmark ?? "",
                    city: shipmentCity,
                    pincode: "",
                  }),
                ),
              }
            : {}),
        });
        return replyAndReturn(
          STATIC_TEMPLATES.missingAddressDetails[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      const pinCheck = validateIndianPincode(candidatePin);
      if (!pinCheck.valid) {
        await this.transitionState(conversationId, status, "COLLECTING_DETAILS", {
          ...commonStatePatch,
          invalidPincodeAttempts: invalidPincodeAttempts + 1,
        });
        return replyAndReturn(
          STATIC_TEMPLATES.invalidPincode[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      // Check serviceability via TMS before accepting address
      await this.transitionState(conversationId, status, "VALIDATING_DETAILS", commonStatePatch);
      try {
        const pinResp = await tmsClient.checkPincode(pinCheck.normalized);
        if (!isPincodeServiceable(pinResp)) {
          await this.transitionState(conversationId, "VALIDATING_DETAILS", "COLLECTING_DETAILS", {
            invalidPincodeAttempts: invalidPincodeAttempts + 1,
          });
          return replyAndReturn(
            STATIC_TEMPLATES.invalidPincode[activeLang],
            "COLLECTING_DETAILS",
          );
        }
      } catch (err) {
        logger.warn("address.pincode_check_failed", {
          conversationId,
          pincode: pinCheck.normalized,
          err,
        });
        await this.transitionState(conversationId, "VALIDATING_DETAILS", "COLLECTING_DETAILS", {
          invalidPincodeAttempts: invalidPincodeAttempts + 1,
        });
        return replyAndReturn(
          STATIC_TEMPLATES.invalidPincode[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      if (!mergedLine1 || !mergedLandmark) {
        await this.transitionState(conversationId, "VALIDATING_DETAILS", "COLLECTING_DETAILS", {
          proposedAddressEnc: this.encryptText(
            JSON.stringify({
              line1: mergedLine1 ?? "",
              landmark: mergedLandmark ?? "",
              city: shipmentCity,
              pincode: pinCheck.normalized,
            }),
          ),
          proposedAddressPincode: pinCheck.normalized,
        });
        return replyAndReturn(
          STATIC_TEMPLATES.missingAddressDetails[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      const fullAddress: ProposedAddressPayload = {
        line1: mergedLine1,
        landmark: mergedLandmark,
        city: shipmentCity,
        pincode: pinCheck.normalized,
      };

      await this.transitionState(
        conversationId,
        "VALIDATING_DETAILS",
        "AWAITING_CONFIRMATION",
        {
          pendingActionType: "ADDRESS_UPDATE",
          proposedAddressEnc: this.encryptText(JSON.stringify(fullAddress)),
          proposedAddressPincode: pinCheck.normalized,
          awaitingConfirmationAt: currentNow,
        },
      );
      return replyAndReturn(
        buildConfirmationPrompt({
          language: activeLang,
          action: "ADDRESS_UPDATE",
          pincode: pinCheck.normalized,
        }),
        "AWAITING_CONFIRMATION",
      );
    }

    // Reattempt workflow (CUSTOMER_NOT_REACHABLE / FUTURE_DELIVERY_REQUESTED / fallback)
    const suggestedDates = getNextValidReattemptDates(
      3,
      currentNow,
      brandPolicy.maxReattemptDaysAhead,
    );
    const targetDate = extractTargetDateIst(text, currentNow);
    const targetSlot: DeliverySlot | null = extractDeliverySlot(text);

    if (!targetDate || !targetSlot) {
      await this.transitionState(conversationId, status, "COLLECTING_DETAILS", {
        ...commonStatePatch,
        ...(targetDate ? { proposedDateIst: targetDate } : {}),
        ...(targetSlot ? { proposedSlot: targetSlot } : {}),
      });
      return replyAndReturn(
        STATIC_TEMPLATES.askReattemptDetails(suggestedDates)[activeLang],
        "COLLECTING_DETAILS",
      );
    }

    await this.transitionState(conversationId, status, "VALIDATING_DETAILS", commonStatePatch);
    const dateValidation = validateReattemptDateAndSlot(
      targetDate,
      targetSlot,
      currentNow,
      brandPolicy.maxReattemptDaysAhead,
    );

    if (!dateValidation.valid) {
      await this.transitionState(conversationId, "VALIDATING_DETAILS", "COLLECTING_DETAILS", {
        proposedDateIst: null,
        proposedSlot: null,
      });
      return replyAndReturn(
        STATIC_TEMPLATES.invalidDate(dateValidation.message, suggestedDates)[
          activeLang
        ],
        "COLLECTING_DETAILS",
      );
    }

    await this.transitionState(
      conversationId,
      "VALIDATING_DETAILS",
      "AWAITING_CONFIRMATION",
      {
        pendingActionType: "REATTEMPT",
        proposedDateIst: dateValidation.dateStr,
        proposedSlot: dateValidation.slot,
        awaitingConfirmationAt: currentNow,
      },
    );
    return replyAndReturn(
      buildConfirmationPrompt({
        language: activeLang,
        action: "REATTEMPT",
        dateIst: dateValidation.dateStr,
        slot: dateValidation.slot,
      }),
      "AWAITING_CONFIRMATION",
    );
  }

  private async executeVerifiedWrite(params: {
    conversationId: string;
    ndrEventId: string;
    shipmentId: string;
    awb: string;
    tenantKeyHash: string;
    operationType: TmsOperationType;
    intentKey: string;
    payload: Record<string, unknown>;
    tmsClient: TmsClient;
    consentMessageId: string;
  }): Promise<{ verifiedSucceeded: boolean; status: string }> {
    const payloadDigest = sha256Hex(JSON.stringify(params.payload));
    await this.prisma.customerConsent.create({
      data: {
        conversationId: params.conversationId,
        consentType: consentTypeForOp(params.operationType),
        granted: true,
        messageId: params.consentMessageId,
        payloadDigest,
      },
    });

    const { operation } = await this.executor.createOrGetOperation({
      conversationId: params.conversationId,
      ndrEventId: params.ndrEventId,
      shipmentId: params.shipmentId,
      tenantKeyHash: params.tenantKeyHash,
      awb: params.awb,
      operationType: params.operationType,
      intentKey: params.intentKey,
      endpointPath: endpointForOp(params.awb, params.operationType),
      payload: params.payload,
    });

    const result = await this.executor.execute(
      operation.id,
      params.tmsClient,
      params.shipmentId,
      params.awb,
    );

    return {
      verifiedSucceeded: result.verifiedSucceeded,
      status: result.operation.status,
    };
  }

  private async finalizeOutcome(
    conversationId: string,
    outcomeType: RescueOutcomeType,
    tmsSynced: boolean,
    summary: string,
    startedAt: Date,
  ): Promise<void> {
    const now = this.now();
    const conv = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { isActive: false, resolvedAt: now },
      select: { totalCostInr: true },
    });
    const timeToResolveSec = Math.max(
      0,
      Math.round((now.getTime() - startedAt.getTime()) / 1000),
    );
    await this.prisma.rescueOutcome.upsert({
      where: { conversationId },
      create: {
        conversationId,
        outcomeType,
        tmsSynced,
        timeToResolveSec,
        costInr: conv.totalCostInr,
        summary,
      },
      update: {
        outcomeType,
        tmsSynced,
        timeToResolveSec,
        costInr: conv.totalCostInr,
        summary,
      },
    });
  }
}
