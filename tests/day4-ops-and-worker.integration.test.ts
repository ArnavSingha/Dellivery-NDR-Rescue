import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as opsOverviewGet } from "@/app/api/ops/overview/route";
import { POST as webhookPost } from "@/app/api/webhooks/tms/route";
import { ReminderService } from "@/modules/conversation/reminders";
import { NdrPoller } from "@/modules/ingestion/ndr-poller";
import { authenticateOpsRequest, OpsAuthError } from "@/modules/ops/auth";
import { OpsService } from "@/modules/ops/service";
import { encryptSecret, serializeEnvelope } from "@/modules/security/crypto";
import { TmsClient } from "@/modules/tms/client";
import { PostgresTmsRateLimiter } from "@/modules/tms/rate-limiter";
import type { HttpResponse } from "@/modules/tms/types";
import {
  buildLiveShipmentReconciler,
  DurableJobRunner,
} from "@/worker/job-runner";

function loadLocalEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && m[1] && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2] ?? "";
    }
  }
}
loadLocalEnv();

const DB_URL = process.env.DATABASE_URL ?? "";
const ENC_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY ?? randomBytes(32).toString("base64");
const PEPPER =
  process.env.PII_HASH_PEPPER ?? randomBytes(32).toString("base64");

function makeJsonResponse(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

let prisma: PrismaClient;
const createdAwbs: string[] = [];
const createdJobKeys: string[] = [];
const createdBrandSlugs: string[] = [];

beforeAll(async () => {
  prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  await prisma.$queryRaw`SELECT 1`;
  process.env.OPS_API_KEY = "test-ops-secret-key-12345";
});

afterAll(async () => {
  await prisma.scheduledJob.deleteMany({
    where: { dedupeKey: { in: createdJobKeys } },
  });
  if (createdAwbs.length > 0) {
    const shipments = await prisma.shipment.findMany({
      where: { awb: { in: createdAwbs } },
      select: { id: true },
    });
    const sIds = shipments.map((s) => s.id);
    const ndrs = await prisma.ndrEvent.findMany({
      where: { shipmentId: { in: sIds } },
      select: { id: true },
    });
    const nIds = ndrs.map((n) => n.id);
    await prisma.tmsOperation.deleteMany({ where: { ndrEventId: { in: nIds } } });
    await prisma.conversation.deleteMany({ where: { ndrEventId: { in: nIds } } });
    await prisma.optOut.deleteMany({ where: { shipmentId: { in: sIds } } });
    await prisma.ndrEvent.deleteMany({ where: { id: { in: nIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: sIds } } });
  }
  if (createdBrandSlugs.length > 0) {
    await prisma.brand.deleteMany({
      where: { slug: { in: createdBrandSlugs } },
    });
  }
  await prisma.tmsRateLimitBucket.deleteMany({});
  await prisma.$disconnect();
});

describe("Day 4: Persistent Worker & NDR Polling", () => {
  it("leases a job to at most one concurrent worker via SKIP LOCKED", async () => {
    await prisma.scheduledJob.deleteMany({
      where: { jobType: "POLL_NDR_FEED" },
    });
    const key = `concurrent-job-${randomUUID().slice(0, 8)}`;
    createdJobKeys.push(key);
    await prisma.scheduledJob.create({
      data: {
        jobType: "POLL_NDR_FEED",
        status: "PENDING",
        dedupeKey: key,
        runAt: new Date(Date.now() - 1000),
      },
    });

    const w1 = new DurableJobRunner({
      prisma,
      workerId: "w1",
      tmsBaseUrl: "https://mock.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
    });
    const w2 = new DurableJobRunner({
      prisma,
      workerId: "w2",
      tmsBaseUrl: "https://mock.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
    });

    let runs = 0;
    const handler = async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 80));
    };

    const [r1, r2] = await Promise.all([
      w1.processOne({ POLL_NDR_FEED: handler }),
      w2.processOne({ POLL_NDR_FEED: handler }),
    ]);

    expect(runs).toBe(1);
    expect([r1.processed, r2.processed].filter(Boolean).length).toBe(1);
  });

  it("recovers stale expired leases and retries failures with bounded attempts", async () => {
    const key = `stale-job-${randomUUID().slice(0, 8)}`;
    createdJobKeys.push(key);
    await prisma.scheduledJob.create({
      data: {
        jobType: "POLL_NDR_FEED",
        status: "LEASED",
        lockedBy: "dead-worker",
        leaseExpiresAt: new Date(Date.now() - 5000), // expired!
        dedupeKey: key,
        runAt: new Date(Date.now() - 10000),
        attempts: 1,
        maxAttempts: 2,
      },
    });

    const worker = new DurableJobRunner({
      prisma,
      workerId: "recovery-worker",
      tmsBaseUrl: "https://mock.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
    });

    const res = await worker.processOne({
      POLL_NDR_FEED: async () => {
        throw new Error("boom");
      },
    });
    expect(res.processed).toBe(true);
    expect(res.outcome).toBe("FAILED"); // attempt 2 == maxAttempts 2
  });

  it("ingests paginated live-envelope GET /v1/ndr ({data, next_page}) and deduplicates repeats", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb1 = `DLV-POLL-1-${suffix}`;
    const awb2 = `DLV-POLL-2-${suffix}`;
    const brandName = `PollBrand-${suffix}`;
    createdAwbs.push(awb1, awb2);
    createdBrandSlugs.push(brandName.toLowerCase());

    const makeItem = (awb: string, id: string) => ({
      ndr_id: id,
      awb,
      brand: brandName,
      reason_code: "CUSTOMER_NOT_REACHABLE",
      courier_remark: "No answer",
      attempt_no: 1,
      attempted_at: "2026-12-24T01:00:00.000Z",
      payment_mode: "COD",
      cod_amount: 500,
      customer: { name: "Poll User", phone: "9876500001", preferred_language: null },
      address: { line1: "Secret Line 1", city: "Mumbai", pincode: "400001" },
      items: [{ sku: "SKU1", name: "Item", qty: 1 }],
    });

    const client = new TmsClient({
      baseUrl: "https://mock.test",
      apiKey: `poll-key-${suffix}`,
      rateLimiter: new PostgresTmsRateLimiter(prisma),
      transport: async (req) => {
    const reqPage = new URL(req.url).searchParams.get("page");
        if (reqPage === "1") {
          return makeJsonResponse(200, {
            data: [makeItem(awb1, `NDR-P1-${suffix}`)],
            page: 1,
            per_page: 1,
            total: 2,
            next_page: 2,
          });
        }
        return makeJsonResponse(200, {
          data: [makeItem(awb2, `NDR-P2-${suffix}`)],
          page: 2,
          per_page: 1,
          total: 2,
          next_page: null,
        });
      },
    });

    const poller = new NdrPoller({
      prisma,
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
    });

    const first = await poller.pollOpenNdrs(client, `poll-key-${suffix}`, {
      perPage: 1,
    });
    expect(first.pagesFetched).toBe(2);
    expect(first.createdCount).toBe(2);
    expect(first.skippedDuplicateCount).toBe(0);

    const second = await poller.pollOpenNdrs(client, `poll-key-${suffix}`, {
      perPage: 1,
    });
    expect(second.createdCount).toBe(0);
    expect(second.skippedDuplicateCount).toBe(2);
  });

  it("matches live-verified GET /v1/shipments/{awb} payload in reconciler", () => {
    const reconciler = buildLiveShipmentReconciler(ENC_KEY);
    const enc = serializeEnvelope(
      encryptSecret(JSON.stringify({ date: "2026-12-25", slot: "morning" }), ENC_KEY),
    );
    const verdict = reconciler({
      operation: {
        operationType: "REATTEMPT",
        requestPayloadEnc: enc,
      } as never,
      shipmentResponse: {
        status: "REATTEMPT_SCHEDULED",
        next_attempt: { date: "2026-12-25", slot: "morning" },
      },
    });
    expect(verdict).toBe("PROVEN_SUCCEEDED");
  });
});

describe("Day 4: Webhook Gate, Ops Auth, Takeover, Isolation & KPIs", () => {
  it("defers unsigned webhook activation (501) and enforces Ops auth (401)", async () => {
    const wh = await webhookPost();
    expect(wh.status).toBe(501);

    const unauth = await opsOverviewGet(
      new Request("http://localhost/api/ops/overview"),
    );
    expect(unauth.status).toBe(401);

    expect(() =>
      authenticateOpsRequest(
        new Request("http://localhost/api/ops/overview", {
          headers: { "x-ops-api-key": "wrong" },
        }),
      ),
    ).toThrow(OpsAuthError);
  });

  it("enforces cross-brand isolation, PII masking, takeover/release guards, and KPI math", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb = `DLV-OPS-${suffix}`;
    const brandName = `OpsBrand-${suffix}`;
    const brandSlug = brandName.toLowerCase();
    createdAwbs.push(awb);
    createdBrandSlugs.push(brandSlug);

    const brand = await prisma.brand.create({
      data: { name: brandName, slug: brandSlug },
    });
    const shipment = await prisma.shipment.create({
      data: {
        awb,
        brandId: brand.id,
        paymentMode: "COD",
        codAmount: 1000,
        itemSku: "SKU1",
        itemName: "Watch",
        customerNameEnc: serializeEnvelope(encryptSecret("Secret Name", ENC_KEY)),
        customerPhoneEnc: serializeEnvelope(encryptSecret("9999988888", ENC_KEY)),
        customerPhoneHash: `hash-ops-${suffix}`,
        addressLine1Enc: serializeEnvelope(encryptSecret("Secret Street 99", ENC_KEY)),
        addressCity: "Bengaluru",
        addressPincode: "560038",
      },
    });
    const ndr = await prisma.ndrEvent.create({
      data: {
        externalNdrId: `NDR-OPS-${suffix}`,
        shipmentId: shipment.id,
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        courierRemark: "Off",
        attemptNo: 1,
        attemptedAt: new Date(),
        source: "poll",
        tenantKeyHash: "k",
      },
    });
    const conv = await prisma.conversation.create({
      data: {
        ndrEventId: ndr.id,
        isActive: true,
        source: "eval",
        tmsApiKeyCiphertext: "TOP_SECRET_CIPHER",
        totalCostInr: 1.4,
        state: {
          create: {
            status: "HUMAN_HANDOFF",
            detectedLanguage: "en",
          },
        },
      },
    });

    const ops = new OpsService(prisma, ENC_KEY);
    const reminders = new ReminderService(prisma, { encryptionKey: ENC_KEY });
    await reminders.scheduleOneReminder(conv.id);

    // Cross-brand access blocked!
    await expect(
      ops.getConversationDetail(
        { operator: "op1", brandSlug: "other-brand" },
        conv.id,
      ),
    ).rejects.toThrow(/FORBIDDEN/);

    // PII & encrypted TMS keys NEVER returned in detail DTO
    const detail = await ops.getConversationDetail({ operator: "op1" }, conv.id);
    const json = JSON.stringify(detail);
    expect(json).not.toContain("TOP_SECRET_CIPHER");
    expect(json).not.toContain("Secret Name");
    expect(json).not.toContain("9999988888");
    expect(json).not.toContain("Secret Street 99");

    // Take Over locks bot and cancels reminders
    await ops.takeOverConversation({ operator: "fatima" }, conv.id);
    const pendingRem = await prisma.scheduledJob.count({
      where: { conversationId: conv.id, status: "PENDING" },
    });
    expect(pendingRem).toBe(0);

    // Block release when unresolved NEEDS_REVIEW operation exists
    const unresolvedOp = await prisma.tmsOperation.create({
      data: {
        conversationId: conv.id,
        ndrEventId: ndr.id,
        operationType: "REATTEMPT",
        intentKey: `op-${suffix}`,
        endpointPath: `/v1/shipments/${awb}/reattempt`,
        idempotencyKey: `idem-ops-${suffix}`,
        payloadHash: "h",
        requestPayloadEnc: "enc",
        status: "NEEDS_REVIEW",
      },
    });
    await expect(
      ops.releaseToAi({ operator: "fatima" }, conv.id),
    ).rejects.toThrow(/CONFLICT/);

    // Once resolved, release succeeds and restores WAITING_FOR_CUSTOMER
    await prisma.tmsOperation.update({
      where: { id: unresolvedOp.id },
      data: { status: "SUCCEEDED" },
    });
    const released = await ops.releaseToAi({ operator: "fatima" }, conv.id);
    expect(released.humanTakeoverActive).toBe(false);
    expect(released.status).toBe("WAITING_FOR_CUSTOMER");

    // KPI check scoped to this brand
    const metrics = await ops.getOverviewMetrics({
      operator: "fatima",
      brandSlug,
    });
    expect(metrics.totalNdrs).toBe(1);
    expect(metrics.rescueActionsCompleted).toBe(0);
    expect(metrics.definitions.rescueActionsCompleted).toContain(
      "does NOT claim physical delivery",
    );
  });
});
