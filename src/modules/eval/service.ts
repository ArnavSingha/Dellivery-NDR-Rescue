import { z } from "zod";
import type { NdrReasonCode, PrismaClient } from "@prisma/client";
import { ConversationOrchestrator } from "@/modules/conversation/orchestrator";
import { ReminderService } from "@/modules/conversation/reminders";
import { createConfiguredLlmProvider } from "@/modules/language/openai-llm-provider";
import {
  decryptSecret,
  encryptSecret,
  fingerprintApiKey,
  hmacPhoneHash,
  serializeEnvelope,
} from "@/modules/security/crypto";
import { logger } from "@/modules/security/logger";
import { TmsClient } from "@/modules/tms/client";
import { TmsError } from "@/modules/tms/errors";
import {
  TmsOperationExecutor,
  type AmbiguousWriteReconciler,
} from "@/modules/tms/operation-executor";
import { PostgresTmsRateLimiter } from "@/modules/tms/rate-limiter";
import type { HttpTransport } from "@/modules/tms/types";
import { buildLiveShipmentReconciler } from "@/worker/job-runner";
import type {
  EvalCreateConversationResponse,
  EvalSendMessageResponse,
} from "./contracts";

export class EvalHttpError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "EvalHttpError";
    this.status = status;
  }
}

const rawNdrEventSchema = z.object({
  ndr_id: z.string().min(1),
  awb: z.string().min(1),
  brand: z.string().min(1),
  reason_code: z.enum([
    "CUSTOMER_NOT_REACHABLE",
    "ADDRESS_ISSUE",
    "FUTURE_DELIVERY_REQUESTED",
    "CUSTOMER_REFUSED",
    "COD_NOT_READY",
  ]),
  courier_remark: z.string(),
  attempt_no: z.number().int().min(1),
  attempted_at: z.string().min(1),
  payment_mode: z.string().min(1),
  cod_amount: z.number().int().min(0),
  customer: z.object({
    name: z.string().min(1),
    phone: z.string().min(1),
    preferred_language: z.string().nullable().optional(),
  }),
  address: z.object({
    line1: z.string().min(1),
    city: z.string().min(1),
    pincode: z.string().regex(/^\d{6}$/),
  }),
  items: z
    .array(
      z.object({
        sku: z.string().min(1),
        name: z.string().min(1),
        qty: z.number().int().min(1),
      }),
    )
    .min(1),
});

type RawNdrEvent = z.infer<typeof rawNdrEventSchema>;

function extractNdrFromPage(
  page: Record<string, unknown>,
  targetAwb: string,
): RawNdrEvent | null {
  const candidates: unknown[] = [];
  for (const key of ["items", "data", "ndrs", "results", "events"]) {
    const val = page[key];
    if (Array.isArray(val)) {
      candidates.push(...val);
    }
  }
  if (candidates.length === 0 && typeof page.awb === "string") {
    candidates.push(page);
  }

  for (const item of candidates) {
    const parsed = rawNdrEventSchema.safeParse(item);
    if (parsed.success && parsed.data.awb === targetAwb) {
      return parsed.data;
    }
  }
  return null;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface EvalServiceConfig {
  prisma: PrismaClient;
  tmsBaseUrl: string;
  encryptionKey: string;
  piiHashPepper: string;
  transport?: HttpTransport;
  reconciler?: AmbiguousWriteReconciler;
  now?: () => Date;
  workerId?: string;
}

export class EvalService {
  private readonly prisma: PrismaClient;
  private readonly tmsBaseUrl: string;
  private readonly encryptionKey: string;
  private readonly piiHashPepper: string;
  private readonly transport?: HttpTransport;
  private readonly now: () => Date;
  private readonly rateLimiter: PostgresTmsRateLimiter;
  private readonly executor: TmsOperationExecutor;
  private readonly orchestrator: ConversationOrchestrator;
  private readonly reminders: ReminderService;

  constructor(config: EvalServiceConfig) {
    this.prisma = config.prisma;
    this.tmsBaseUrl = config.tmsBaseUrl;
    this.encryptionKey = config.encryptionKey;
    this.piiHashPepper = config.piiHashPepper;
    this.transport = config.transport;
    this.now = config.now ?? (() => new Date());
    this.rateLimiter = new PostgresTmsRateLimiter(config.prisma);
    this.executor = new TmsOperationExecutor(config.prisma, {
      encryptionKey: config.encryptionKey,
      workerId: config.workerId ?? "eval-api",
      reconciler:
        config.reconciler ?? buildLiveShipmentReconciler(config.encryptionKey),
    });
    const { provider } = createConfiguredLlmProvider();
    this.orchestrator = new ConversationOrchestrator({
      prisma: config.prisma,
      encryptionKey: config.encryptionKey,
      executor: this.executor,
      llmProvider: provider,
      now: this.now,
    });
    this.reminders = new ReminderService(config.prisma, {
      encryptionKey: config.encryptionKey,
    });
  }

  private buildTmsClient(apiKey: string): TmsClient {
    return new TmsClient({
      baseUrl: this.tmsBaseUrl,
      apiKey,
      rateLimiter: this.rateLimiter,
      transport: this.transport,
    });
  }

  async createConversation(input: {
    awb: string;
    tms_api_key: string;
  }): Promise<EvalCreateConversationResponse> {
    const keyHash = fingerprintApiKey(input.tms_api_key);
    const client = this.buildTmsClient(input.tms_api_key);

    // 1. Authenticate against TMS & fetch authoritative NDR for AWB (scan past page 1 if filter ignored)
    const perPage = 50;
    const maxPages = 20;
    let ndrData: RawNdrEvent | null = null;
    try {
      for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
        const page = await client.listNdr({
          awb: input.awb,
          perPage,
          page: pageNum,
        });
        ndrData = extractNdrFromPage(page, input.awb);
        if (ndrData) break;

        const hasNextPage =
          Boolean(page.next_page) || page.has_more === true;
        const pageItems = Array.isArray(page.data)
          ? page.data
          : Array.isArray(page.items)
            ? page.items
            : [];
        if (!hasNextPage && pageItems.length < perPage) {
          break;
        }
      }
    } catch (err) {
      if (err instanceof TmsError) {
        if (err.kind === "UNAUTHORIZED") {
          throw new EvalHttpError(401, "TMS authentication failed");
        }
        if (err.kind === "NOT_FOUND") {
          throw new EvalHttpError(404, "AWB not found in TMS");
        }
        if (err.kind === "RATE_LIMITED") {
          throw new EvalHttpError(429, "TMS rate limit exceeded");
        }
        throw new EvalHttpError(502, "Failed to fetch NDR from TMS");
      }
      throw new EvalHttpError(502, "Failed to contact TMS");
    }

    if (!ndrData) {
      throw new EvalHttpError(404, "NDR event not found for supplied AWB");
    }

    // 2. Upsert Brand, Shipment (encrypted PII), NdrEvent, and Timeline
    const firstItem = ndrData.items[0];
    if (!firstItem) {
      throw new EvalHttpError(502, "NDR event missing item data");
    }

    const brandSlug = slugify(ndrData.brand) || "unknown-brand";
    const brand = await this.prisma.brand.upsert({
      where: { name: ndrData.brand },
      create: { name: ndrData.brand, slug: brandSlug },
      update: {},
    });

    const encName = serializeEnvelope(
      encryptSecret(ndrData.customer.name, this.encryptionKey),
    );
    const encPhone = serializeEnvelope(
      encryptSecret(ndrData.customer.phone, this.encryptionKey),
    );
    const phoneHash = hmacPhoneHash(ndrData.customer.phone, this.piiHashPepper);
    const encAddrLine1 = serializeEnvelope(
      encryptSecret(ndrData.address.line1, this.encryptionKey),
    );

    const shipment = await this.prisma.shipment.upsert({
      where: { awb: ndrData.awb },
      create: {
        awb: ndrData.awb,
        brandId: brand.id,
        paymentMode: ndrData.payment_mode,
        codAmount: ndrData.cod_amount,
        itemSku: firstItem.sku,
        itemName: firstItem.name,
        itemQty: firstItem.qty,
        customerNameEnc: encName,
        customerPhoneEnc: encPhone,
        customerPhoneHash: phoneHash,
        preferredLanguageRaw: ndrData.customer.preferred_language ?? null,
        addressLine1Enc: encAddrLine1,
        addressCity: ndrData.address.city,
        addressPincode: ndrData.address.pincode,
        lastSyncedAt: this.now(),
      },
      update: {
        paymentMode: ndrData.payment_mode,
        codAmount: ndrData.cod_amount,
        customerNameEnc: encName,
        customerPhoneEnc: encPhone,
        customerPhoneHash: phoneHash,
        preferredLanguageRaw: ndrData.customer.preferred_language ?? null,
        addressLine1Enc: encAddrLine1,
        addressCity: ndrData.address.city,
        addressPincode: ndrData.address.pincode,
        lastSyncedAt: this.now(),
      },
    });

    const ndrEvent = await this.prisma.ndrEvent.upsert({
      where: { externalNdrId: ndrData.ndr_id },
      create: {
        externalNdrId: ndrData.ndr_id,
        shipmentId: shipment.id,
        reasonCode: ndrData.reason_code as NdrReasonCode,
        courierRemark: ndrData.courier_remark,
        attemptNo: ndrData.attempt_no,
        attemptedAt: new Date(ndrData.attempted_at),
        status: "OPEN",
        source: "eval",
        tenantKeyHash: keyHash,
        rawPayloadEnc: serializeEnvelope(
          encryptSecret(JSON.stringify(ndrData), this.encryptionKey),
        ),
      },
      update: {},
    });

    // 3. Encrypt the caller-supplied TMS credential for this conversation
    const encryptedKey = encryptSecret(input.tms_api_key, this.encryptionKey, 1);

    // 4. Start (or return existing active) conversation
    const { conversationId, response } =
      await this.orchestrator.startConversation({
        ndrEventId: ndrEvent.id,
        source: "eval",
        tmsApiKeyCipher: {
          ciphertext: encryptedKey.ciphertext,
          iv: encryptedKey.iv,
          authTag: encryptedKey.authTag,
          keyVersion: encryptedKey.keyVersion,
          keyHash,
        },
      });

    // 5. Schedule at most one durable reminder for silent customers
    if (response.status === "WAITING_FOR_CUSTOMER") {
      await this.reminders.scheduleOneReminder(conversationId, this.now());
    }

    await this.prisma.shipmentTimelineEvent.create({
      data: {
        shipmentId: shipment.id,
        eventType: "EVAL_CONVERSATION_STARTED",
        source: "eval",
        detailsMasked: {
          conversationId,
          reasonCode: ndrData.reason_code,
          language: response.language,
        },
      },
    });

    logger.info("eval.conversation.started", {
      conversationId,
      awb: ndrData.awb,
      reasonCode: ndrData.reason_code,
      language: response.language,
      keyHash,
    });

    return {
      conversation_id: conversationId,
      messages: response.messages,
    };
  }

  async sendMessage(input: {
    conversationId: string;
    text: string;
  }): Promise<EvalSendMessageResponse> {
    // Serialize concurrent turns for the same conversation via PostgreSQL advisory lock
    const conv = await this.prisma.conversation.findUnique({
      where: { id: input.conversationId },
      select: {
        id: true,
        tmsApiKeyCiphertext: true,
        tmsApiKeyIv: true,
        tmsApiKeyAuthTag: true,
        tmsApiKeyVersion: true,
        tmsKeyHash: true,
      },
    });

    if (!conv) {
      throw new EvalHttpError(404, "Conversation not found");
    }

    if (
      !conv.tmsApiKeyCiphertext ||
      !conv.tmsApiKeyIv ||
      !conv.tmsApiKeyAuthTag
    ) {
      throw new EvalHttpError(500, "Conversation TMS credential is missing");
    }

    // Decrypt strictly for this conversation — NEVER fall back to another key
    let decryptedApiKey: string;
    try {
      decryptedApiKey = decryptSecret(
        {
          ciphertext: conv.tmsApiKeyCiphertext,
          iv: conv.tmsApiKeyIv,
          authTag: conv.tmsApiKeyAuthTag,
          keyVersion: conv.tmsApiKeyVersion,
        },
        this.encryptionKey,
      );
    } catch {
      logger.error("eval.credential_decryption_failed", {
        conversationId: conv.id,
        keyHash: conv.tmsKeyHash,
      });
      throw new EvalHttpError(500, "Failed to decrypt conversation credentials");
    }

    // Cancel any pending reminder immediately once customer replies
    await this.reminders.cancelPendingReminders(conv.id);

    const client = this.buildTmsClient(decryptedApiKey);

    const response = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${conv.id}))`;
        return this.orchestrator.handleCustomerMessage({
          conversationId: conv.id,
          text: input.text,
          tmsClient: client,
        });
      },
      { timeout: 30_000, maxWait: 10_000 },
    );

    return {
      messages: response.messages,
    };
  }
}
