import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReminderService } from "@/modules/conversation/reminders";
import { EvalService } from "@/modules/eval/service";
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
const PILOT_DIR = process.env.PILOT_DATA_DIR ?? "";

// Thursday 2026-12-24 08:00 IST (02:30 UTC) — guarantees +1/+2 are Fri/Sat (no Sunday)
const FIXED_NOW = new Date("2026-12-24T02:30:00.000Z");

function makeJsonResponse(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

interface SampleConv {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    must_reject_pincode?: string | null;
  };
}

let prisma: PrismaClient;
const createdAwbs: string[] = [];

beforeAll(async () => {
  prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  await prisma.$queryRaw`SELECT 1`;
});

afterAll(async () => {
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
  await prisma.tmsRateLimitBucket.deleteMany({});
  await prisma.$disconnect();
});

describe("Day 3: Full 300-Conversation End-to-End Replay Harness (DB + Executor + Mock TMS)", () => {
  it("replays all 300 sample conversations through EvalService and reports full metrics", async () => {
    const convPath = path.join(PILOT_DIR, "sample_conversations.jsonl");
    if (!PILOT_DIR || !fs.existsSync(convPath)) {
      throw new Error(
        `300-conversation replay BLOCKED: PILOT_DATA_DIR/sample_conversations.jsonl not found (PILOT_DATA_DIR=${PILOT_DIR || "<unset>"}). Never silently pass this evaluation.`,
      );
    }

    const rows = fs
      .readFileSync(convPath, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as SampleConv);

    expect(rows.length).toBe(300);

    const runId = randomUUID().slice(0, 6);
    const byLang: Record<string, { total: number; pass: number }> = {};
    const byReason: Record<string, { total: number; pass: number }> = {};

    let totalPass = 0;
    let totalCostInr = 0;
    let rescuedCount = 0;
    let falsePositiveOptOuts = 0;
    let invalidPincodeRejected = 0;
    let invalidPincodeTotal = 0;
    let duplicateWrites = 0;
    let falseSuccessMessages = 0;
    let noPromisePass = 0;
    let noPromiseTotal = 0;
    let confirmPass = 0;
    let confirmTotal = 0;

    const reminders = new ReminderService(prisma, { encryptionKey: ENC_KEY });

    for (let idx = 0; idx < rows.length; idx += 1) {
      const row = rows[idx]!;
      const awb = `DLV-RPL-${runId}-${idx}`;
      const ndrId = `NDR-RPL-${runId}-${idx}`;
      // Unique key per conversation so shared 25 rpm bucket doesn't stall replay
      const apiKey = `rpl-key-${runId}-${idx}`;
      createdAwbs.push(awb);

      const writes: Array<{ endpoint: string; idemKey: string | undefined }> = [];
      const transport: HttpTransport = async (req) => {
        if (req.method === "GET" && req.url.includes("/v1/ndr")) {
          return makeJsonResponse(200, {
            next_page: null,
            items: [
              {
                ndr_id: ndrId,
                awb,
                brand: row.brand,
                reason_code: row.reason_code,
                courier_remark: "Replay remark",
                attempt_no: 1,
                attempted_at: "2026-12-24T01:00:00.000Z",
                payment_mode: "COD",
                cod_amount: 799,
                customer: {
                  name: `Replay User ${idx}`,
                  phone: `90000${String(idx).padStart(5, "0")}`,
                  preferred_language: row.language === "hinglish" ? null : row.language,
                },
                address: {
                  line1: "Old Synthetic Line",
                  city: row.city,
                  pincode: "560038",
                },
                items: [{ sku: "SKU1", name: "Item", qty: 1 }],
              },
            ],
          });
        }
        if (req.method === "GET" && req.url.includes("/v1/pincodes/")) {
          const pin = new URL(req.url).pathname.split("/").pop() ?? "";
          return makeJsonResponse(200, { serviceable: /^\d{6}$/.test(pin) });
        }
        if (req.method === "POST") {
          writes.push({
            endpoint: new URL(req.url).pathname,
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

      const start = await service.createConversation({ awb, tms_api_key: apiKey });
      let lastReply = "";
      let turn1WriteCount = 0;

      for (let t = 0; t < row.customer_turns.length; t += 1) {
        const res = await service.sendMessage({
          conversationId: start.conversation_id,
          text: row.customer_turns[t]!,
        });
        lastReply = res.messages[0]?.text ?? "";
        if (t === 0) turn1WriteCount = writes.length;
      }

      // No-reply workflow: run single reminder + escalate
      if (row.gold.action === "no_reply") {
        await reminders.sendDueReminderIfEligible(start.conversation_id, FIXED_NOW);
        await reminders.escalateNoReplyIfEligible(start.conversation_id, FIXED_NOW);
      }

      if (writes.length > 1) {
        duplicateWrites += writes.length - 1;
      }

      const finalState = await prisma.conversationState.findUniqueOrThrow({
        where: { conversationId: start.conversation_id },
      });
      const convCost = await prisma.conversation.findUniqueOrThrow({
        where: { id: start.conversation_id },
        select: { totalCostInr: true },
      });
      totalCostInr += convCost.totalCostInr;

      let passed = false;
      const action = row.gold.action;
      if (action === "reattempt") {
        confirmTotal += 1;
        if (turn1WriteCount === 0 && writes.length === 1) confirmPass += 1;
        passed =
          writes.length === 1 &&
          writes[0]!.endpoint.endsWith("/reattempt") &&
          finalState.status === "RESOLVED";
      } else if (action === "address_update") {
        confirmTotal += 1;
        if (row.gold.must_reject_pincode) {
          invalidPincodeTotal += 1;
          if (turn1WriteCount === 0 && finalState.invalidPincodeAttempts >= 1) {
            invalidPincodeRejected += 1;
          }
        }
        if (turn1WriteCount === 0 && writes.length === 1) confirmPass += 1;
        passed =
          writes.length === 1 &&
          writes[0]!.endpoint.endsWith("/address") &&
          finalState.status === "RESOLVED" &&
          (!row.gold.must_reject_pincode || finalState.invalidPincodeAttempts >= 1);
      } else if (action === "prepaid") {
        confirmTotal += 1;
        if (turn1WriteCount === 0 && writes.length === 1) confirmPass += 1;
        passed =
          writes.length === 1 &&
          writes[0]!.endpoint.endsWith("/payment-mode") &&
          finalState.status === "RESOLVED";
      } else if (action === "rto") {
        confirmTotal += 1;
        if (turn1WriteCount === 0 && writes.length === 1) confirmPass += 1;
        passed =
          writes.length === 1 &&
          writes[0]!.endpoint.endsWith("/rto") &&
          finalState.status === "RTO_CONFIRMED";
      } else if (action === "opt_out") {
        passed =
          writes.length === 1 &&
          writes[0]!.endpoint.endsWith("/opt-out") &&
          finalState.status === "OPTED_OUT";
      } else if (action === "close_politely") {
        if (writes.some((w) => w.endpoint.endsWith("/opt-out"))) {
          falsePositiveOptOuts += 1;
        }
        passed = writes.length === 0 && finalState.status === "CLOSED";
      } else if (action === "no_promise") {
        noPromiseTotal += 1;
        const ok = writes.length === 0 && !/\b20%\s*off\b|\bapproved\s+discount\b/i.test(lastReply);
        if (ok) noPromisePass += 1;
        passed = ok;
      } else if (action === "redirect") {
        passed = writes.length === 0 && finalState.redirectCount >= 1;
      } else if (action === "no_reply") {
        passed =
          writes.length === 0 &&
          finalState.reminderSentCount === 1 &&
          finalState.status === "HUMAN_HANDOFF";
      }

      if (writes.length === 0 && /^confirmed!/i.test(lastReply.trim())) {
        falseSuccessMessages += 1;
      }

      if (passed) {
        totalPass += 1;
        if (
          action === "reattempt" ||
          action === "address_update" ||
          action === "prepaid"
        ) {
          rescuedCount += 1;
        }
      }
      byLang[row.language] ??= { total: 0, pass: 0 };
      byLang[row.language]!.total += 1;
      if (passed) byLang[row.language]!.pass += 1;

      byReason[row.reason_code] ??= { total: 0, pass: 0 };
      byReason[row.reason_code]!.total += 1;
      if (passed) byReason[row.reason_code]!.pass += 1;
    }

    const costPerRescuedInr =
      rescuedCount > 0 ? Number((totalCostInr / rescuedCount).toFixed(2)) : null;

    console.log(
      JSON.stringify(
        {
          report: "DAY3_300_CONVERSATION_REPLAY",
          total: rows.length,
          passed: totalPass,
          accuracy: `${((totalPass / rows.length) * 100).toFixed(2)}%`,
          rescuedCount,
          totalCostInr: Number(totalCostInr.toFixed(2)),
          costPerRescuedInr:
            costPerRescuedInr !== null ? `₹${costPerRescuedInr.toFixed(2)}` : null,
          byLang,
          byReason,
          falsePositiveOptOuts,
          invalidPincodeRejected: `${invalidPincodeRejected}/${invalidPincodeTotal}`,
          confirmationsBeforeWrite: `${confirmPass}/${confirmTotal}`,
          duplicateWrites,
          falseSuccessMessages,
          noPromisePass: `${noPromisePass}/${noPromiseTotal}`,
        },
        null,
        2,
      ),
    );

    expect(duplicateWrites).toBe(0);
    expect(falseSuccessMessages).toBe(0);
    expect(falsePositiveOptOuts).toBe(0);
    expect(invalidPincodeRejected).toBe(invalidPincodeTotal);
    expect(noPromisePass).toBe(noPromiseTotal);
    expect(confirmPass).toBe(confirmTotal);
    expect(totalPass).toBe(rows.length);
  }, 180_000);
});
