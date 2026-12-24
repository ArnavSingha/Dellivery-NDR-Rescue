import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TmsClient } from "@/modules/tms/client";
import { TmsOperationExecutor } from "@/modules/tms/operation-executor";
import { PostgresTmsRateLimiter } from "@/modules/tms/rate-limiter";
import type { HttpResponse } from "@/modules/tms/types";

function loadLocalEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (match && match[1] && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2] ?? "";
    }
  }
}

loadLocalEnv();

const DB_URL = process.env.DATABASE_URL ?? "";
const ENC_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY ?? randomBytes(32).toString("base64");

function makeJsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): HttpResponse {
  const map = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    status,
    headers: { get: (n) => map.get(n.toLowerCase()) ?? null },
    text: async () => JSON.stringify(body),
  };
}

let prisma: PrismaClient;
let dbAvailable = false;
const createdBrandIds: string[] = [];

async function seedFixture(suffix: string) {
  const brand = await prisma.brand.create({
    data: {
      name: `TestBrand-${suffix}`,
      slug: `test-brand-${suffix}`.toLowerCase(),
    },
  });
  createdBrandIds.push(brand.id);

  const shipment = await prisma.shipment.create({
    data: {
      awb: `DLVTEST-${suffix}`,
      brandId: brand.id,
      paymentMode: "COD",
      codAmount: 999,
      itemSku: "SKU1",
      itemName: "Test Item",
      customerNameEnc: "enc",
      customerPhoneEnc: "enc",
      customerPhoneHash: `hash-${suffix}`,
      addressLine1Enc: "enc",
      addressCity: "Bengaluru",
      addressPincode: "560038",
    },
  });

  const ndr = await prisma.ndrEvent.create({
    data: {
      externalNdrId: `NDRTEST-${suffix}`,
      shipmentId: shipment.id,
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      courierRemark: "Phone off",
      attemptNo: 1,
      attemptedAt: new Date(),
      source: "test",
      tenantKeyHash: "tenant-test-hash",
    },
  });

  const conversation = await prisma.conversation.create({
    data: {
      ndrEventId: ndr.id,
      isActive: true,
      source: "eval",
    },
  });

  return { brand, shipment, ndr, conversation };
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbAvailable = true;
  } catch {
    dbAvailable = false;
  }
});

afterAll(async () => {
  if (dbAvailable && createdBrandIds.length > 0) {
    // Cleanup test fixtures in reverse FK order
    const shipments = await prisma.shipment.findMany({
      where: { brandId: { in: createdBrandIds } },
      select: { id: true },
    });
    const shipmentIds = shipments.map((s) => s.id);
    const ndrs = await prisma.ndrEvent.findMany({
      where: { shipmentId: { in: shipmentIds } },
      select: { id: true },
    });
    const ndrIds = ndrs.map((n) => n.id);
    await prisma.tmsOperation.deleteMany({ where: { ndrEventId: { in: ndrIds } } });
    await prisma.conversation.deleteMany({ where: { ndrEventId: { in: ndrIds } } });
    await prisma.ndrEvent.deleteMany({ where: { id: { in: ndrIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: shipmentIds } } });
    await prisma.brand.deleteMany({ where: { id: { in: createdBrandIds } } });
  }
  await prisma.$disconnect();
});

describe("PostgreSQL constraints, shared rate limiter & idempotent executor", () => {
  it("prevents duplicate active conversations per NDR via partial unique index", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running for integration tests");
    }
    const suffix = randomUUID().slice(0, 8);
    const { ndr, conversation } = await seedFixture(suffix);

    await expect(
      prisma.conversation.create({
        data: {
          ndrEventId: ndr.id,
          isActive: true,
          source: "eval",
        },
      }),
    ).rejects.toThrow();

    // Closing the first allows a new active conversation
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { isActive: false },
    });
    const second = await prisma.conversation.create({
      data: {
        ndrEventId: ndr.id,
        isActive: true,
        source: "eval",
      },
    });
    expect(second.isActive).toBe(true);
  });

  it("shares API-key rate limit bucket and 429 cooldown across instances", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running for integration tests");
    }
    const keyHash = `rl-test-${randomUUID().slice(0, 8)}`;
    const now = new Date("2026-12-24T10:00:00.000Z");

    const limiterA = new PostgresTmsRateLimiter(
      prisma,
      { maxPerMinute: 30, sustainedPerMinute: 25, capacity: 2 },
      { now: () => now, sleep: async () => undefined },
    );
    const limiterB = new PostgresTmsRateLimiter(
      prisma,
      { maxPerMinute: 30, sustainedPerMinute: 25, capacity: 2 },
      { now: () => now, sleep: async () => undefined },
    );

    expect((await limiterA.tryAcquire(keyHash)).allowed).toBe(true);
    expect((await limiterB.tryAcquire(keyHash)).allowed).toBe(true);
    const blocked = await limiterA.tryAcquire(keyHash);
    expect(blocked.allowed).toBe(false);
    expect(blocked.waitMs).toBeGreaterThan(0);

    await limiterB.applyCooldown(keyHash, 5000);
    const cooled = await limiterA.tryAcquire(keyHash);
    expect(cooled.allowed).toBe(false);
    expect(cooled.waitMs).toBeGreaterThanOrEqual(4900);

    await prisma.tmsRateLimitBucket.delete({ where: { keyHash } });
  });

  it("deduplicates concurrent createOrGetOperation and leases single concurrent execute", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running for integration tests");
    }
    const suffix = randomUUID().slice(0, 8);
    const { shipment, ndr, conversation } = await seedFixture(suffix);

    const exec1 = new TmsOperationExecutor(prisma, {
      encryptionKey: ENC_KEY,
      workerId: "worker-1",
    });
    const exec2 = new TmsOperationExecutor(prisma, {
      encryptionKey: ENC_KEY,
      workerId: "worker-2",
    });

    const input = {
      conversationId: conversation.id,
      ndrEventId: ndr.id,
      shipmentId: shipment.id,
      tenantKeyHash: "tenant-test-hash",
      awb: shipment.awb,
      operationType: "REATTEMPT" as const,
      intentKey: "reattempt-2026-12-25-morning",
      endpointPath: `/v1/shipments/${shipment.awb}/reattempt`,
      payload: { date: "2026-12-25", slot: "morning" },
    };

    const [a, b] = await Promise.all([
      exec1.createOrGetOperation(input),
      exec2.createOrGetOperation(input),
    ]);
    expect(a.operation.id).toBe(b.operation.id);
    expect(a.operation.idempotencyKey).toBe(b.operation.idempotencyKey);

    let httpCalls = 0;
    const limiter = new PostgresTmsRateLimiter(prisma);
    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: `k-${suffix}`,
      rateLimiter: limiter,
      transport: async () => {
        httpCalls += 1;
        await new Promise((r) => setTimeout(r, 80));
        return makeJsonResponse(200, { ok: true });
      },
    });

    const [r1, r2] = await Promise.all([
      exec1.execute(a.operation.id, client, shipment.id, shipment.awb),
      exec2.execute(a.operation.id, client, shipment.id, shipment.awb),
    ]);

    expect(httpCalls).toBe(1);
    expect(r1.verifiedSucceeded || r2.verifiedSucceeded).toBe(true);
    expect(r1.wasDuplicateOrAlreadyHandled || r2.wasDuplicateOrAlreadyHandled).toBe(
      true,
    );

    const timeline = await prisma.shipmentTimelineEvent.findMany({
      where: { shipmentId: shipment.id },
    });
    expect(timeline.some((t) => t.eventType.startsWith("TMS_OP_PENDING_"))).toBe(
      true,
    );
    expect(
      timeline.some((t) => t.eventType.startsWith("TMS_OP_SUCCEEDED_")),
    ).toBe(true);

    await prisma.tmsRateLimitBucket.deleteMany({
      where: {
        keyHash: { not: "" },
      },
    });
  });

  it("handles lost response (successful write + timeout) via reconciler without duplicate write", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running for integration tests");
    }
    const suffix = randomUUID().slice(0, 8);
    const { shipment, ndr, conversation } = await seedFixture(suffix);

    let postCalls = 0;
    let getCalls = 0;
    let serverApplied = false;

    const executor = new TmsOperationExecutor(prisma, {
      encryptionKey: ENC_KEY,
      workerId: "worker-reconcile",
      reconciler: ({ shipmentResponse }) => {
        return shipmentResponse.reattempt_applied === true
          ? "PROVEN_SUCCEEDED"
          : "INCONCLUSIVE";
      },
    });

    const { operation } = await executor.createOrGetOperation({
      conversationId: conversation.id,
      ndrEventId: ndr.id,
      shipmentId: shipment.id,
      tenantKeyHash: "tenant-test-hash",
      awb: shipment.awb,
      operationType: "REATTEMPT",
      intentKey: "reattempt-lost-response",
      endpointPath: `/v1/shipments/${shipment.awb}/reattempt`,
      payload: { date: "2026-12-25", slot: "afternoon" },
    });

    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: `k-lost-${suffix}`,
      rateLimiter: new PostgresTmsRateLimiter(prisma),
      transport: async (req) => {
        if (req.method === "POST") {
          postCalls += 1;
          serverApplied = true; // Server DID apply the write, then response was lost!
          const err = new Error("timeout");
          err.name = "AbortError";
          throw err;
        }
        getCalls += 1;
        return makeJsonResponse(200, { reattempt_applied: serverApplied });
      },
    });

    const result = await executor.execute(
      operation.id,
      client,
      shipment.id,
      shipment.awb,
    );
    expect(postCalls).toBe(1);
    expect(getCalls).toBe(1);
    expect(result.verifiedSucceeded).toBe(true);
    expect(result.operation.status).toBe("SUCCEEDED");
    expect(result.operation.idempotencyKey).toBe(operation.idempotencyKey);
  });

  it("marks ambiguous write NEEDS_REVIEW when reconciler cannot prove outcome", async () => {
    if (!dbAvailable) {
      throw new Error("PostgreSQL must be running for integration tests");
    }
    const suffix = randomUUID().slice(0, 8);
    const { shipment, ndr, conversation } = await seedFixture(suffix);

    const executor = new TmsOperationExecutor(prisma, {
      encryptionKey: ENC_KEY,
      workerId: "worker-review",
      reconciler: () => "INCONCLUSIVE",
    });

    const { operation } = await executor.createOrGetOperation({
      conversationId: conversation.id,
      ndrEventId: ndr.id,
      shipmentId: shipment.id,
      tenantKeyHash: "tenant-test-hash",
      awb: shipment.awb,
      operationType: "ADDRESS_UPDATE",
      intentKey: "addr-inconclusive",
      endpointPath: `/v1/shipments/${shipment.awb}/address`,
      payload: {
        line1: "House 1",
        landmark: "Park",
        city: "Bengaluru",
        pincode: "560038",
      },
    });

    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: `k-inc-${suffix}`,
      rateLimiter: new PostgresTmsRateLimiter(prisma),
      transport: async (req) => {
        if (req.method === "POST") {
          const err = new Error("timeout");
          err.name = "AbortError";
          throw err;
        }
        return makeJsonResponse(200, { status: "open" });
      },
    });

    const result = await executor.execute(
      operation.id,
      client,
      shipment.id,
      shipment.awb,
    );
    expect(result.verifiedSucceeded).toBe(false);
    expect(result.operation.status).toBe("NEEDS_REVIEW");
  });
});
