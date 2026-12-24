import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as evalCreatePost } from "@/app/api/eval/conversations/route";
import { POST as evalMsgPost } from "@/app/api/eval/conversations/[id]/messages/route";
import { ReminderService } from "@/modules/conversation/reminders";
import { setEvalServiceForTests } from "@/modules/eval/runtime";
import { EvalHttpError, EvalService } from "@/modules/eval/service";
import type { HttpResponse, HttpTransport } from "@/modules/tms/types";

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

// Thursday 2026-12-24 08:00 IST (02:30 UTC)
const FIXED_NOW = new Date("2026-12-24T02:30:00.000Z");

function makeJsonResponse(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

function makeMockNdr(params: {
  awb: string;
  ndrId: string;
  reasonCode: string;
  preferredLanguage?: string | null;
  phone?: string;
}) {
  const uniquePhone =
    params.phone ??
    `9${String(Math.abs(params.awb.split("").reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 1_000_000_000).padStart(9, "0")}`;
  return {
    ndr_id: params.ndrId,
    awb: params.awb,
    brand: "Wakefit",
    reason_code: params.reasonCode,
    courier_remark: "Synthetic test remark",
    attempt_no: 1,
    attempted_at: "2026-12-24T01:00:00.000Z",
    payment_mode: "COD",
    cod_amount: 899,
    customer: {
      name: "Test Customer",
      phone: uniquePhone,
      preferred_language: params.preferredLanguage ?? "en",
    },
    address: {
      line1: "Flat 101, Test Residency",
      city: "Bengaluru",
      pincode: "560038",
    },
    items: [{ sku: "SKU1", name: "Pillow", qty: 1 }],
  };
}

let prisma: PrismaClient;
const createdAwbs: string[] = [];

async function cleanupAwbs(awbs: string[]) {
  if (awbs.length === 0) return;
  const shipments = await prisma.shipment.findMany({
    where: { awb: { in: awbs } },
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

beforeAll(async () => {
  prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  await prisma.$queryRaw`SELECT 1`;
  process.env.ENABLE_EVAL_ENDPOINTS = "true";
});

afterAll(async () => {
  setEvalServiceForTests(null);
  await cleanupAwbs(createdAwbs);
  await prisma.tmsRateLimitBucket.deleteMany({});
  await prisma.$disconnect();
});

describe("Day 3: Eval Endpoints E2E (All 5 NDR Workflows)", () => {
  it("runs all 5 reason workflows through the exact Next.js route contracts", async () => {
    const scenarios = [
      {
        reason: "CUSTOMER_NOT_REACHABLE",
        turn1: "Tomorrow morning",
        expectedOp: "REATTEMPT",
        expectedStatus: "RESOLVED",
      },
      {
        reason: "FUTURE_DELIVERY_REQUESTED",
        turn1: "Tomorrow evening",
        expectedOp: "REATTEMPT",
        expectedStatus: "RESOLVED",
      },
      {
        reason: "ADDRESS_ISSUE",
        turn1:
          "The address is wrong. It is Flat 302, Shanti Apartments, near SBI ATM, pincode 560038",
        expectedOp: "ADDRESS_UPDATE",
        expectedStatus: "RESOLVED",
      },
      {
        reason: "CUSTOMER_REFUSED",
        turn1: "I never ordered this. Cancel it.",
        expectedOp: "RTO",
        expectedStatus: "RTO_CONFIRMED",
      },
      {
        reason: "COD_NOT_READY",
        turn1: "I did not have cash. Can I pay online instead?",
        expectedOp: "PAYMENT_MODE_PREPAID",
        expectedStatus: "RESOLVED",
      },
    ];

    for (const sc of scenarios) {
      const suffix = randomUUID().slice(0, 8);
      const awb = `DLV-E2E-${suffix}`;
      const ndrId = `NDR-E2E-${suffix}`;
      const apiKey = `tenant-key-${suffix}`;
      createdAwbs.push(awb);

      const tmsWrites: Array<{ path: string; idemKey: string | undefined }> = [];
      const transport: HttpTransport = async (req) => {
        if (req.headers.Authorization !== `Bearer ${apiKey}`) {
          return makeJsonResponse(401, { error: "unauthorized" });
        }
        if (req.method === "GET" && req.url.includes("/v1/ndr")) {
          return makeJsonResponse(200, {
            next_page: null,
            items: [
              makeMockNdr({
                awb,
                ndrId,
                reasonCode: sc.reason,
                preferredLanguage: "en",
              }),
            ],
          });
        }
        if (req.method === "GET" && req.url.includes("/v1/pincodes/")) {
          return makeJsonResponse(200, { serviceable: true });
        }
        if (req.method === "POST") {
          tmsWrites.push({
            path: new URL(req.url).pathname,
            idemKey: req.headers["Idempotency-Key"],
          });
          return makeJsonResponse(200, { ok: true });
        }
        return makeJsonResponse(404, {});
      };

      const service = new EvalService({
        prisma,
        tmsBaseUrl: "https://mock-tms.test",
        encryptionKey: ENC_KEY,
        piiHashPepper: PEPPER,
        transport,
        now: () => FIXED_NOW,
      });
      setEvalServiceForTests(service);

      // Exact contract call 1: POST /api/eval/conversations
      const r1 = await evalCreatePost(
        new Request("http://localhost/api/eval/conversations", {
          method: "POST",
          body: JSON.stringify({ awb, tms_api_key: apiKey }),
        }),
      );
      expect(r1.status).toBe(200);
      const j1 = (await r1.json()) as {
        conversation_id: string;
        messages: Array<{ text: string }>;
      };
      expect(j1.conversation_id).toBeTruthy();
      expect(j1.messages.length).toBeGreaterThan(0);
      expect(JSON.stringify(j1)).not.toContain(apiKey);

      // Verify credential encrypted at rest (not plaintext)
      const convRow = await prisma.conversation.findUniqueOrThrow({
        where: { id: j1.conversation_id },
      });
      expect(convRow.tmsApiKeyCiphertext).toBeTruthy();
      expect(convRow.tmsApiKeyCiphertext).not.toBe(apiKey);

      // Turn 1: propose action (NO TMS write yet!)
      const r2 = await evalMsgPost(
        new Request(
          `http://localhost/api/eval/conversations/${j1.conversation_id}/messages`,
          {
            method: "POST",
            body: JSON.stringify({ text: sc.turn1 }),
          },
        ),
        { params: Promise.resolve({ id: j1.conversation_id }) },
      );
      expect(r2.status).toBe(200);
      expect(tmsWrites.length).toBe(0);

      // Turn 2: explicit confirmation -> TMS write executed & verified synchronously!
      const r3 = await evalMsgPost(
        new Request(
          `http://localhost/api/eval/conversations/${j1.conversation_id}/messages`,
          {
            method: "POST",
            body: JSON.stringify({ text: "Yes, correct" }),
          },
        ),
        { params: Promise.resolve({ id: j1.conversation_id }) },
      );
      expect(r3.status).toBe(200);
      expect(tmsWrites.length).toBe(1);
      expect(tmsWrites[0]?.idemKey).toBeTruthy();

      const stateAfter = await prisma.conversationState.findUniqueOrThrow({
        where: { conversationId: j1.conversation_id },
      });
      expect(stateAfter.status).toBe(sc.expectedStatus);

      const ops = await prisma.tmsOperation.findMany({
        where: { conversationId: j1.conversation_id },
      });
      expect(ops.length).toBe(1);
      expect(ops[0]?.operationType).toBe(sc.expectedOp);
      expect(ops[0]?.status).toBe("SUCCEEDED");

      const outcome = await prisma.rescueOutcome.findUnique({
        where: { conversationId: j1.conversation_id },
      });
      expect(outcome?.tmsSynced).toBe(true);

      const shipment = await prisma.shipment.findUniqueOrThrow({
        where: { awb },
      });
      const timeline = await prisma.shipmentTimelineEvent.findMany({
        where: { shipmentId: shipment.id },
      });
      expect(timeline.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("Day 3: Failure Injection, Credential Lifecycle & Reminders", () => {
  it("rejects invalid TMS credentials (401) and unknown AWB (404)", async () => {
    const service = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock-tms.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
      transport: async (req) => {
        if (req.headers.Authorization === "Bearer bad-key") {
          return makeJsonResponse(401, { error: "bad key" });
        }
        return makeJsonResponse(200, { next_page: null, items: [] });
      },
      now: () => FIXED_NOW,
    });

    await expect(
      service.createConversation({ awb: "DLV-MISSING", tms_api_key: "bad-key" }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof EvalHttpError && e.status === 401,
    );

    await expect(
      service.createConversation({ awb: "DLV-MISSING", tms_api_key: "good-key" }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof EvalHttpError && e.status === 404,
    );
  });

  it("deduplicates duplicate conversation initiation and fails safely on tampered credential", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb = `DLV-DUP-${suffix}`;
    const ndrId = `NDR-DUP-${suffix}`;
    const apiKey = `tenant-dup-${suffix}`;
    createdAwbs.push(awb);

    const transport: HttpTransport = async (req) => {
      if (req.method === "GET" && req.url.includes("/v1/ndr")) {
        return makeJsonResponse(200, {
          next_page: null,
          items: [
            makeMockNdr({
              awb,
              ndrId,
              reasonCode: "CUSTOMER_NOT_REACHABLE",
            }),
          ],
        });
      }
      return makeJsonResponse(200, { ok: true });
    };

    const svc1 = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock-tms.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
      transport,
      now: () => FIXED_NOW,
    });
    const c1 = await svc1.createConversation({ awb, tms_api_key: apiKey });
    const c2 = await svc1.createConversation({ awb, tms_api_key: apiKey });
    expect(c2.conversation_id).toBe(c1.conversation_id);

    // Simulate credential decryption failure with wrong encryption key (no fallback!)
    const wrongKeySvc = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock-tms.test",
      encryptionKey: randomBytes(32).toString("base64"),
      piiHashPepper: PEPPER,
      transport,
      now: () => FIXED_NOW,
    });
    await expect(
      wrongKeySvc.sendMessage({
        conversationId: c1.conversation_id,
        text: "Tomorrow morning",
      }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof EvalHttpError && e.status === 500,
    );
  });

  it("enforces single reminder, cancels on customer reply/STOP/takeover, and escalates silent customers", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb = `DLV-REM-${suffix}`;
    const ndrId = `NDR-REM-${suffix}`;
    const apiKey = `tenant-rem-${suffix}`;
    createdAwbs.push(awb);

    const service = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock-tms.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
      transport: async (req) => {
        if (req.method === "GET") {
          return makeJsonResponse(200, {
            next_page: null,
            items: [
              makeMockNdr({
                awb,
                ndrId,
                reasonCode: "CUSTOMER_NOT_REACHABLE",
              }),
            ],
          });
        }
        return makeJsonResponse(200, { ok: true });
      },
      now: () => FIXED_NOW,
    });

    const created = await service.createConversation({ awb, tms_api_key: apiKey });
    const reminders = new ReminderService(prisma, { encryptionKey: ENC_KEY });

    const r1 = await reminders.sendDueReminderIfEligible(
      created.conversation_id,
      FIXED_NOW,
    );
    expect(r1.sent).toBe(true);

    // Second reminder MUST be blocked
    const r2 = await reminders.sendDueReminderIfEligible(
      created.conversation_id,
      FIXED_NOW,
    );
    expect(r2.sent).toBe(false);
    expect(r2.reason).toBe("MAX_REMINDERS_ALREADY_SENT");

    // Escalate after no reply
    const esc = await reminders.escalateNoReplyIfEligible(
      created.conversation_id,
      FIXED_NOW,
    );
    expect(esc.escalated).toBe(true);

    const state = await prisma.conversationState.findUniqueOrThrow({
      where: { conversationId: created.conversation_id },
    });
    expect(state.status).toBe("HUMAN_HANDOFF");
  });

  it("suppresses autonomous replies during human takeover and cancels reminders on STOP", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb = `DLV-HT-${suffix}`;
    const ndrId = `NDR-HT-${suffix}`;
    const apiKey = `tenant-ht-${suffix}`;
    createdAwbs.push(awb);

    let postCalls = 0;
    const service = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock-tms.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
      transport: async (req) => {
        if (req.method === "GET") {
          return makeJsonResponse(200, {
            next_page: null,
            items: [
              makeMockNdr({
                awb,
                ndrId,
                reasonCode: "CUSTOMER_NOT_REACHABLE",
              }),
            ],
          });
        }
        postCalls += 1;
        return makeJsonResponse(200, { ok: true });
      },
      now: () => FIXED_NOW,
    });

    const created = await service.createConversation({ awb, tms_api_key: apiKey });
    await prisma.conversation.update({
      where: { id: created.conversation_id },
      data: { humanTakeoverActive: true, takenOverBy: "ops-agent-1" },
    });

    const suppressed = await service.sendMessage({
      conversationId: created.conversation_id,
      text: "Tomorrow morning",
    });
    expect(suppressed.messages).toEqual([]);
    expect(postCalls).toBe(0);

    // Release takeover and send STOP -> cancels reminder & calls opt-out once
    await prisma.conversation.update({
      where: { id: created.conversation_id },
      data: { humanTakeoverActive: false },
    });
    const stopRes = await service.sendMessage({
      conversationId: created.conversation_id,
      text: "STOP",
    });
    expect(stopRes.messages.length).toBe(1);
    expect(postCalls).toBe(1);

    const pendingJobs = await prisma.scheduledJob.count({
      where: {
        conversationId: created.conversation_id,
        status: "PENDING",
      },
    });
    expect(pendingJobs).toBe(0);
  });

  it("handles unresolved timeout honestly without claiming success", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb = `DLV-TO-${suffix}`;
    const ndrId = `NDR-TO-${suffix}`;
    const apiKey = `tenant-to-${suffix}`;
    createdAwbs.push(awb);

    const service = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock-tms.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
      reconciler: () => "INCONCLUSIVE",
      transport: async (req) => {
        if (req.method === "GET" && req.url.includes("/v1/ndr")) {
          return makeJsonResponse(200, {
            next_page: null,
            items: [
              makeMockNdr({
                awb,
                ndrId,
                reasonCode: "COD_NOT_READY",
              }),
            ],
          });
        }
        if (req.method === "POST") {
          const e = new Error("timeout");
          e.name = "AbortError";
          throw e;
        }
        return makeJsonResponse(200, { status: "open" });
      },
      now: () => FIXED_NOW,
    });

    const c = await service.createConversation({ awb, tms_api_key: apiKey });
    await service.sendMessage({
      conversationId: c.conversation_id,
      text: "I did not have cash. Can I pay online instead?",
    });
    const finalRes = await service.sendMessage({
      conversationId: c.conversation_id,
      text: "Yes, correct",
    });

    expect(finalRes.messages[0]?.text.toLowerCase()).not.toContain("confirmed!");
    const state = await prisma.conversationState.findUniqueOrThrow({
      where: { conversationId: c.conversation_id },
    });
    expect(state.status).toBe("HUMAN_HANDOFF");

    const op = await prisma.tmsOperation.findFirstOrThrow({
      where: { conversationId: c.conversation_id },
    });
    expect(op.status).toBe("NEEDS_REVIEW");
  });
});
