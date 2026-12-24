import { z } from "zod";
import type { NdrReasonCode, PrismaClient } from "@prisma/client";
import {
  encryptSecret,
  fingerprintApiKey,
  hmacPhoneHash,
  serializeEnvelope,
} from "@/modules/security/crypto";
import { logger } from "@/modules/security/logger";
import type { TmsClient } from "@/modules/tms/client";
import type { TmsNdrPage } from "@/modules/tms/types";

const ndrItemSchema = z.object({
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

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "unknown-brand"
  );
}

/**
 * Extracts NDR items from the live-verified GET /v1/ndr envelope (`{ data: [...] }`),
 * with fallback to `items` for compatibility.
 */
export function extractNdrItems(page: TmsNdrPage): unknown[] {
  if (Array.isArray(page.data)) return page.data;
  if (Array.isArray(page.items)) return page.items;
  return [];
}

export interface NdrPollResult {
  pagesFetched: number;
  seenCount: number;
  createdCount: number;
  skippedDuplicateCount: number;
  invalidCount: number;
}

export interface NdrPollerConfig {
  prisma: PrismaClient;
  encryptionKey: string;
  piiHashPepper: string;
}

export class NdrPoller {
  private readonly prisma: PrismaClient;
  private readonly encryptionKey: string;
  private readonly piiHashPepper: string;

  constructor(config: NdrPollerConfig) {
    this.prisma = config.prisma;
    this.encryptionKey = config.encryptionKey;
    this.piiHashPepper = config.piiHashPepper;
  }

  async pollOpenNdrs(
    client: TmsClient,
    apiKey: string,
    opts: { maxPages?: number; perPage?: number; startPage?: number } = {},
  ): Promise<NdrPollResult> {
    const tenantKeyHash = fingerprintApiKey(apiKey);
    const result: NdrPollResult = {
      pagesFetched: 0,
      seenCount: 0,
      createdCount: 0,
      skippedDuplicateCount: 0,
      invalidCount: 0,
    };

    await client.listAllNdrPages({
      status: "open",
      perPage: opts.perPage ?? 50,
      startPage: opts.startPage ?? 1,
      maxPages: opts.maxPages ?? 50,
      onPage: async (_pageNum, data) => {
        result.pagesFetched += 1;
        const items = extractNdrItems(data);

        for (const raw of items) {
          result.seenCount += 1;
          const parsed = ndrItemSchema.safeParse(raw);
          if (!parsed.success) {
            result.invalidCount += 1;
            continue;
          }
          const ndr = parsed.data;
          const existing = await this.prisma.ndrEvent.findUnique({
            where: { externalNdrId: ndr.ndr_id },
            select: { id: true },
          });
          if (existing) {
            result.skippedDuplicateCount += 1;
            continue;
          }

          const firstItem = ndr.items[0]!;
          const brand = await this.prisma.brand.upsert({
            where: { name: ndr.brand },
            create: { name: ndr.brand, slug: slugify(ndr.brand) },
            update: {},
          });

          const shipment = await this.prisma.shipment.upsert({
            where: { awb: ndr.awb },
            create: {
              awb: ndr.awb,
              brandId: brand.id,
              paymentMode: ndr.payment_mode,
              codAmount: ndr.cod_amount,
              itemSku: firstItem.sku,
              itemName: firstItem.name,
              itemQty: firstItem.qty,
              customerNameEnc: serializeEnvelope(
                encryptSecret(ndr.customer.name, this.encryptionKey),
              ),
              customerPhoneEnc: serializeEnvelope(
                encryptSecret(ndr.customer.phone, this.encryptionKey),
              ),
              customerPhoneHash: hmacPhoneHash(
                ndr.customer.phone,
                this.piiHashPepper,
              ),
              preferredLanguageRaw: ndr.customer.preferred_language ?? null,
              addressLine1Enc: serializeEnvelope(
                encryptSecret(ndr.address.line1, this.encryptionKey),
              ),
              addressCity: ndr.address.city,
              addressPincode: ndr.address.pincode,
              lastSyncedAt: new Date(),
            },
            update: {
              paymentMode: ndr.payment_mode,
              codAmount: ndr.cod_amount,
              preferredLanguageRaw: ndr.customer.preferred_language ?? null,
              addressCity: ndr.address.city,
              addressPincode: ndr.address.pincode,
              lastSyncedAt: new Date(),
            },
          });

          await this.prisma.$transaction([
            this.prisma.ndrEvent.create({
              data: {
                externalNdrId: ndr.ndr_id,
                shipmentId: shipment.id,
                reasonCode: ndr.reason_code as NdrReasonCode,
                courierRemark: ndr.courier_remark,
                attemptNo: ndr.attempt_no,
                attemptedAt: new Date(ndr.attempted_at),
                status: "OPEN",
                source: "poll",
                tenantKeyHash,
                rawPayloadEnc: serializeEnvelope(
                  encryptSecret(JSON.stringify(ndr), this.encryptionKey),
                ),
              },
            }),
            this.prisma.shipmentTimelineEvent.create({
              data: {
                shipmentId: shipment.id,
                eventType: "NDR_INGESTED_BY_POLL",
                source: "worker",
                detailsMasked: {
                  externalNdrId: ndr.ndr_id,
                  reasonCode: ndr.reason_code,
                  attemptNo: ndr.attempt_no,
                },
              },
            }),
          ]);

          result.createdCount += 1;
        }
      },
    });

    logger.info("ndr.poll.completed", {
      tenantKeyHash,
      ...result,
    });
    return result;
  }
}
