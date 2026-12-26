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
  formatIstDate,
  getNextValidReattemptDates,
  validateReattemptDateAndSlot,
} from "@/lib/time";
import {
  detectLanguageFromText,
  resolveInitialLanguage,
} from "@/modules/language/detector";
import {
  callLlmSafely,
  composeReplySafely,
  extractTurnSafely,
  type LlmProvider,
  type LlmTurnExtractionResult,
  NullLlmProvider,
  type ReplyStage,
} from "@/modules/language/llm-provider";
import {
  LocalPlaybookRetriever,
  type PlaybookRetriever,
  resolveBrandTone,
} from "@/modules/language/playbook-retriever";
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
import { TmsError } from "@/modules/tms/errors";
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
  playbookRetriever?: PlaybookRetriever;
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
  if (response.valid === false) return false;
  if (response.serviceable === false) return false;
  if (response.is_serviceable === false) return false;
  if (response.available === false) return false;
  return true;
}

const LLM_ROUTABLE_INTENTS = new Set<string>([
  "REQUEST_RTO",
  "REQUEST_PREPAID",
  "PROVIDE_ADDRESS",
  "PROVIDE_REATTEMPT",
  "HUMAN_REQUEST",
  "OFF_TOPIC_REDIRECT",
]);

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
  private readonly playbookRetriever: PlaybookRetriever;
  private readonly now: () => Date;
  private readonly messagingUnitCostInr: number;

  constructor(deps: OrchestratorDeps) {
    this.prisma = deps.prisma;
    this.encryptionKey = deps.encryptionKey;
    this.executor = deps.executor;
    this.llmProvider = deps.llmProvider ?? new NullLlmProvider();
    this.playbookRetriever =
      deps.playbookRetriever ?? new LocalPlaybookRetriever();
    this.now = deps.now ?? (() => new Date());
    this.messagingUnitCostInr = deps.messagingUnitCostInr ?? 0.35;
  }

  private encryptText(text: string): string {
    return serializeEnvelope(encryptSecret(text, this.encryptionKey));
  }

  private decryptText(serialized: string): string {
    return decryptSecret(deserializeEnvelope(serialized), this.encryptionKey);
  }

  private async recordLlmCost(
    conversationId: string,
    costInr: number,
  ): Promise<void> {
    if (costInr <= 0) return;
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        llmCostInr: { increment: costInr },
        totalCostInr: { increment: costInr },
      },
    });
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
    let masked = redactPiiForLlm(params.text, piiContext).maskedText;
    // Also redact newly supplied address/landmark text in ADDRESS_ISSUE turns
    if (ndr.reasonCode === "ADDRESS_ISSUE") {
      const extractedNewAddr = extractAddressFields(params.text);
      if (extractedNewAddr.line1 || extractedNewAddr.landmark) {
        masked = redactPiiForLlm(masked, {
          addressLine1: extractedNewAddr.line1,
          landmark: extractedNewAddr.landmark,
        }).maskedText;
      }
    }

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
    let effectiveIntent: string = classification.intent;
    let llmSuggestedClarification: string | undefined;
    let llmActiveLang: LanguageCode = activeLang;
    let preExtracted: LlmTurnExtractionResult | undefined;
    if (classification.intent === "AMBIGUOUS") {
      if (this.llmProvider.extractTurn) {
        // Single NLU call returning intent, language, AND structured entities (avoids double LLM call).
        const ext = await extractTurnSafely(
          this.llmProvider,
          masked,
          piiContext,
          {
            reasonCode: ndr.reasonCode,
            language: activeLang,
            currentStatus: state.status,
            savedDateIst: state.proposedDateIst ?? undefined,
            savedSlot: state.proposedSlot ?? undefined,
            savedPincode: state.proposedAddressPincode ?? undefined,
            todayIst: formatIstDate(currentNow),
          },
        );
        preExtracted = ext;
        llmTokensIn = ext.tokensIn;
        llmTokensOut = ext.tokensOut;
        llmCostInr = ext.estimatedCostInr;
        if (
          langDet.confidence < 0.65 &&
          ext.detectedLanguage &&
          (ext.confidence ?? 0) >= 0.7
        ) {
          llmActiveLang = ext.detectedLanguage;
        }
        if (
          !classification.flags.possibleOptOut &&
          ext.intentHint &&
          LLM_ROUTABLE_INTENTS.has(ext.intentHint)
        ) {
          effectiveIntent = ext.intentHint;
        }
      } else {
        const llmRes = await callLlmSafely(
          this.llmProvider,
          masked,
          piiContext,
          { reasonCode: ndr.reasonCode, language: activeLang },
        );
        llmTokensIn = llmRes.tokensIn;
        llmTokensOut = llmRes.tokensOut;
        llmCostInr = llmRes.estimatedCostInr;
        // Honor LLM language tie-break only when deterministic confidence is low.
        if (
          langDet.confidence < 0.65 &&
          llmRes.detectedLanguage &&
          (llmRes.confidence ?? 0) >= 0.7
        ) {
          llmActiveLang = llmRes.detectedLanguage;
        }
        if (llmRes.suggestedClarification?.trim()) {
          llmSuggestedClarification = llmRes.suggestedClarification.trim();
        }
        // Only use non-safety routing hints; never override deterministic safety/confirmation gates
        if (
          !classification.flags.possibleOptOut &&
          llmRes.intentHint &&
          LLM_ROUTABLE_INTENTS.has(llmRes.intentHint)
        ) {
          effectiveIntent = llmRes.intentHint;
        }
      }
    }
    const resolvedLang: LanguageCode = llmActiveLang;

    const inboundMsg = await this.appendMessage({
      conversationId: conv.id,
      direction: "INBOUND",
      senderType: "CUSTOMER",
      language: activeLang,
      text: params.text,
      maskedText: masked,
      intent: effectiveIntent,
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
      stageOverride?: ReplyStage,
    ): Promise<ConversationTurnResponse> => {
      let finalText = text;
      let replyTokensIn = 0;
      let replyTokensOut = 0;
      let replyCostInr = 0;

      // Use guardrailed LLM phrasing only when a composer is configured and NOT on hard STOP/handoff exits.
      if (
        this.llmProvider.composeReply &&
        status !== "OPTED_OUT" &&
        status !== "HUMAN_HANDOFF"
      ) {
        const recent = await this.prisma.message.findMany({
          where: { conversationId: conv.id },
          orderBy: { sequenceNo: "desc" },
          take: 4,
          select: { direction: true, maskedContent: true },
        });
        const recentTurns = recent.reverse().map((m) => ({
          role:
            m.direction === "INBOUND"
              ? ("customer" as const)
              : ("agent" as const),
          maskedText: m.maskedContent,
        }));
        const latestState = await this.prisma.conversationState.findUnique({
          where: { conversationId: conv.id },
          select: {
            pendingActionType: true,
            proposedDateIst: true,
            proposedSlot: true,
            proposedAddressPincode: true,
          },
        });
        const tmsVerified =
          status === "RESOLVED" || status === "RTO_CONFIRMED";
        const stage: ReplyStage = stageOverride
          ? stageOverride
          : tmsVerified
            ? "verified_success"
            : status === "AWAITING_CONFIRMATION"
              ? "confirm"
              : effectiveIntent === "NO_PROMISE"
                ? "no_promise"
                : effectiveIntent === "OFF_TOPIC_REDIRECT"
                  ? "redirect"
                  : status === "CLOSED"
                    ? "close_politely"
                    : "ask_details";

        const brandTone = resolveBrandTone(shipment.brand.name);
        const snippets = await this.playbookRetriever.retrieve({
          brandName: shipment.brand.name,
          reasonCode: ndr.reasonCode,
          language: resolvedLang,
          stage,
        });
        const fallbackCandidate =
          effectiveIntent === "AMBIGUOUS" &&
          stage === "ask_details" &&
          llmSuggestedClarification
            ? llmSuggestedClarification
            : text;

        const composed = await composeReplySafely(this.llmProvider, {
          stage,
          language: resolvedLang,
          brandName: shipment.brand.name,
          brandTone,
          reasonCode: ndr.reasonCode,
          recentTurns,
          playbookSnippets: snippets.map((s) => s.text),
          verifiedFacts: {
            dateIst: latestState?.proposedDateIst ?? undefined,
            slot: latestState?.proposedSlot ?? undefined,
            pincode: latestState?.proposedAddressPincode ?? undefined,
            codAmount: shipment.codAmount,
            itemName: shipment.itemName,
            tmsVerified,
            action: latestState?.pendingActionType ?? undefined,
          },
          fallbackText: fallbackCandidate,
        });
        finalText = composed.text;
        replyTokensIn = composed.tokensIn;
        replyTokensOut = composed.tokensOut;
        replyCostInr = composed.estimatedCostInr;
        logger.info("llm.reply.composed", {
          conversationId: conv.id,
          stage,
          language: resolvedLang,
          usedLlm: composed.usedLlm,
          snippetCount: snippets.length,
        });
      }

      await this.appendMessage({
        conversationId: conv.id,
        direction: "OUTBOUND",
        senderType: "AGENT",
        language: activeLang,
        text: finalText,
        maskedText: finalText,
        tokensIn: replyTokensIn,
        tokensOut: replyTokensOut,
        costInr: this.messagingUnitCostInr + replyCostInr,
      });
      await this.prisma.conversationState.update({
        where: { conversationId: conv.id },
        data: { lastAgentMessageAt: this.now() },
      });
      return {
        messages: [{ text: finalText }],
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
      await this.prisma.scheduledJob.updateMany({
        where: { conversationId: conv.id, status: "PENDING" },
        data: { status: "CANCELLED" },
      });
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
    if (effectiveIntent === "HUMAN_REQUEST") {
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
    if (effectiveIntent === "OFF_TOPIC_REDIRECT") {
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
          await this.transitionState(
            conv.id,
            "WRITE_PENDING",
            finalStatus,
            opType === "ADDRESS_UPDATE"
              ? { proposedAddressEnc: null, proposedAddressPincode: null }
              : {},
          );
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
        const changePrompt: Record<LanguageCode, string> = {
          en: "No problem — I haven't made any changes. Please tell me what you'd like to update instead.",
          hi: "कोई बात नहीं — मैंने कोई बदलाव नहीं किया है। कृपया बताएं आप क्या बदलना चाहते हैं।",
          hinglish: "Koi baat nahi — maine koi change nahi kiya hai. Kripya batayein aap kya update karna chahte hain.",
          ta: "பரவாயில்லை — எந்த மாற்றமும் செய்யப்படவில்லை. எதை மாற்ற விரும்புகிறீர்கள் என்பதைத் தெரிவிக்கவும்.",
        };
        return replyAndReturn(
          changePrompt[activeLang],
          "COLLECTING_DETAILS",
        );
      }

      // If customer provides a clear modification instead of a yes/no
      // (e.g. "No, deliver tomorrow evening instead" or "pincode is 713203"),
      // preserve saved fields for the same action so partial edits merge cleanly.
      if (
        effectiveIntent === "REQUEST_RTO" ||
        effectiveIntent === "REQUEST_PREPAID" ||
        effectiveIntent === "PROVIDE_ADDRESS" ||
        effectiveIntent === "PROVIDE_REATTEMPT"
      ) {
        const keepAddress = effectiveIntent === "PROVIDE_ADDRESS";
        const keepReattempt = effectiveIntent === "PROVIDE_REATTEMPT";
        await this.transitionState(
          conv.id,
          "AWAITING_CONFIRMATION",
          "COLLECTING_DETAILS",
          {
            ...commonStatePatch,
            pendingActionType: null,
            ...(!keepReattempt
              ? { proposedDateIst: null, proposedSlot: null }
              : {}),
            ...(!keepAddress
              ? { proposedAddressEnc: null, proposedAddressPincode: null }
              : {}),
          },
        );
        return this.handleReasonWorkflow({
          conversationId: conv.id,
          shipmentId: shipment.id,
          status: "COLLECTING_DETAILS",
          reasonCode: ndr.reasonCode,
          activeLang,
          text: params.text,
          shipmentCity: shipment.addressCity,
          invalidPincodeAttempts: state.invalidPincodeAttempts,
          commonStatePatch,
          brandPolicy,
          currentNow,
          tmsClient: params.tmsClient,
          intent: effectiveIntent,
          preExtracted,
          replyAndReturn,
        });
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
      shipmentId: shipment.id,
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
      intent: effectiveIntent,
      preExtracted,
      replyAndReturn,
    });
  }

  private async handleReasonWorkflow(params: {
    conversationId: string;
    shipmentId: string;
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
    preExtracted?: LlmTurnExtractionResult;
    replyAndReturn: (
      text: string,
      status: ConversationStatus,
      stageOverride?: ReplyStage,
    ) => Promise<ConversationTurnResponse>;
  }): Promise<ConversationTurnResponse> {
    const {
      conversationId,
      shipmentId,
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
      preExtracted,
      replyAndReturn,
    } = params;

    const handoffIfDisallowed = async (
      operationType: TmsOperationType,
    ): Promise<ConversationTurnResponse | null> => {
      const allowedCheck = isOperationAllowed({
        reasonCode,
        operationType,
        brandPolicy,
      });
      if (!allowedCheck.allowed) {
        await this.transitionState(
          conversationId,
          status,
          "HUMAN_HANDOFF",
          commonStatePatch,
        );
        await this.openHandoff({
          conversationId,
          shipmentId,
          reason: "TMS_WRITE_FAILED",
          note: allowedCheck.reason ?? "Operation disallowed by policy",
        });
        return replyAndReturn(
          STATIC_TEMPLATES.humanHandoff[activeLang],
          "HUMAN_HANDOFF",
        );
      }
      return null;
    };

    // RTO request (e.g. CUSTOMER_REFUSED: "I never ordered this. Cancel it.")
    if (intent === "REQUEST_RTO") {
      const blocked = await handoffIfDisallowed("RTO");
      if (blocked) return blocked;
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
      const blocked = await handoffIfDisallowed("PAYMENT_MODE_PREPAID");
      if (blocked) return blocked;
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
      const blocked = await handoffIfDisallowed("ADDRESS_UPDATE");
      if (blocked) return blocked;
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
      let mergedLine1 = extracted.line1 || prevAddr.line1 || null;
      let mergedLandmark = extracted.landmark || prevAddr.landmark || null;
      let llmPincodeProposal: string | undefined;

      // Untrusted structured LLM fallback when regexes miss house/landmark/pincode (e.g. typos like "huse number 007").
      if (
        this.llmProvider.extractTurn &&
        (!mergedLine1 || !mergedLandmark || (!extracted.pincode && !prevAddr.pincode))
      ) {
        const llmExtract =
          preExtracted ??
          (await extractTurnSafely(
            this.llmProvider,
            text,
            {
              addressLine1: prevAddr.line1,
              landmark: prevAddr.landmark,
            },
            {
              reasonCode,
              language: activeLang,
              currentStatus: status,
              savedPincode: prevAddr.pincode || undefined,
              hasLine1: Boolean(mergedLine1),
              hasLandmark: Boolean(mergedLandmark),
              todayIst: formatIstDate(currentNow),
            },
          ));
        if (!preExtracted) {
          await this.recordLlmCost(conversationId, llmExtract.estimatedCostInr);
        }
        if (!mergedLine1 && llmExtract.line1) mergedLine1 = llmExtract.line1;
        if (!mergedLandmark && llmExtract.landmark)
          mergedLandmark = llmExtract.landmark;
        if (!extracted.pincode && llmExtract.pincode)
          llmPincodeProposal = llmExtract.pincode;
      }

      const previousAddrMissingRepeat =
        status === "COLLECTING_DETAILS" &&
        ((!extracted.line1 && !prevAddr.line1) ||
          (!extracted.landmark && !prevAddr.landmark));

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
          "invalid_input",
        );
      }

      const candidatePin =
        extracted.pincode || llmPincodeProposal || prevAddr.pincode || null;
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
          STATIC_TEMPLATES.askMissingAddress({
            hasLine1: Boolean(mergedLine1),
            hasLandmark: Boolean(mergedLandmark),
            isRepeat: previousAddrMissingRepeat,
          })[activeLang],
          "COLLECTING_DETAILS",
          "ask_details",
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
          "invalid_input",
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
        const isTransient =
          err instanceof TmsError
            ? err.retryable ||
              err.kind === "RATE_LIMITED" ||
              err.kind === "TRANSIENT_SERVER" ||
              err.kind === "AMBIGUOUS_TIMEOUT" ||
              err.kind === "NETWORK_ERROR"
            : false;
        logger.warn("address.pincode_check_failed", {
          conversationId,
          transient: isTransient,
          err,
        });
        if (isTransient) {
          await this.transitionState(
            conversationId,
            "VALIDATING_DETAILS",
            "COLLECTING_DETAILS",
          );
          return replyAndReturn(
            STATIC_TEMPLATES.tmsPendingOrReview[activeLang],
            "COLLECTING_DETAILS",
          );
        }
        await this.transitionState(conversationId, "VALIDATING_DETAILS", "COLLECTING_DETAILS", {
          invalidPincodeAttempts: invalidPincodeAttempts + 1,
        });
        return replyAndReturn(
          STATIC_TEMPLATES.invalidPincode[activeLang],
          "COLLECTING_DETAILS",
          "invalid_input",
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
          STATIC_TEMPLATES.askMissingAddress({
            hasLine1: Boolean(mergedLine1),
            hasLandmark: Boolean(mergedLandmark),
            pincode: pinCheck.normalized,
            isRepeat: previousAddrMissingRepeat,
          })[activeLang],
          "COLLECTING_DETAILS",
          "ask_details",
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
    const reattemptBlocked = await handoffIfDisallowed("REATTEMPT");
    if (reattemptBlocked) return reattemptBlocked;
    const suggestedDates = getNextValidReattemptDates(
      3,
      currentNow,
      brandPolicy.maxReattemptDaysAhead,
    );
    const savedState = await this.prisma.conversationState.findUnique({
      where: { conversationId },
      select: { proposedDateIst: true, proposedSlot: true },
    });
    const extractedDate = extractTargetDateIst(text, currentNow);
    const extractedSlot: DeliverySlot | null = extractDeliverySlot(text);
    let targetDate = extractedDate ?? savedState?.proposedDateIst ?? null;
    let targetSlot: DeliverySlot | null =
      extractedSlot ?? savedState?.proposedSlot ?? null;

    // Untrusted structured LLM fallback when regexes miss a relative/typo date or slot.
    if (this.llmProvider.extractTurn && (!targetDate || !targetSlot)) {
      const llmExtract =
        preExtracted ??
        (await extractTurnSafely(
          this.llmProvider,
          text,
          {},
          {
            reasonCode,
            language: activeLang,
            currentStatus: status,
            savedDateIst: targetDate ?? undefined,
            savedSlot: targetSlot ?? undefined,
            todayIst: formatIstDate(currentNow),
          },
        ));
      if (!preExtracted) {
        await this.recordLlmCost(conversationId, llmExtract.estimatedCostInr);
      }
      if (!targetDate && llmExtract.dateIst) targetDate = llmExtract.dateIst;
      if (!targetSlot && llmExtract.slot) targetSlot = llmExtract.slot;
    }

    if (!targetDate || !targetSlot) {
      await this.transitionState(conversationId, status, "COLLECTING_DETAILS", {
        ...commonStatePatch,
        ...(targetDate ? { proposedDateIst: targetDate } : {}),
        ...(targetSlot ? { proposedSlot: targetSlot } : {}),
      });
      const promptText =
        targetDate && !targetSlot
          ? STATIC_TEMPLATES.askOnlySlot(targetDate)[activeLang]
          : !targetDate && targetSlot
            ? STATIC_TEMPLATES.askOnlyDate(targetSlot, suggestedDates)[
                activeLang
              ]
            : STATIC_TEMPLATES.askReattemptDetails(suggestedDates)[activeLang];
      return replyAndReturn(promptText, "COLLECTING_DETAILS", "ask_details");
    }

    await this.transitionState(conversationId, status, "VALIDATING_DETAILS", commonStatePatch);
    const dateValidation = validateReattemptDateAndSlot(
      targetDate,
      targetSlot,
      currentNow,
      brandPolicy.maxReattemptDaysAhead,
    );

    if (!dateValidation.valid) {
      // Preserve a valid slot (e.g. "morning") even when the requested date was invalid (e.g. Sunday).
      await this.transitionState(conversationId, "VALIDATING_DETAILS", "COLLECTING_DETAILS", {
        proposedDateIst: null,
        proposedSlot: targetSlot,
      });
      return replyAndReturn(
        STATIC_TEMPLATES.invalidDate(dateValidation.message, suggestedDates)[
          activeLang
        ],
        "COLLECTING_DETAILS",
        "invalid_input",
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
