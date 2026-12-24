import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DELETE as sessionDelete,
  GET as sessionGet,
  POST as sessionPost,
} from "@/app/api/ops/session/route";
import { validateReattemptDateAndSlot } from "@/lib/time";
import { EvalService } from "@/modules/eval/service";
import {
  detectLanguageFromText,
  resolveInitialLanguage,
} from "@/modules/language/detector";
import { OPS_SESSION_COOKIE } from "@/modules/ops/auth";
import { classifyCustomerIntent } from "@/modules/policy/classifier";
import { encryptSecret, serializeEnvelope } from "@/modules/security/crypto";
import { TmsClient } from "@/modules/tms/client";
import { PostgresTmsRateLimiter } from "@/modules/tms/rate-limiter";
import type { HttpResponse } from "@/modules/tms/types";
import { buildLiveShipmentReconciler } from "@/worker/job-runner";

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
const FIXED_NOW = new Date("2026-12-24T02:30:00.000Z"); // Thursday 08:00 IST

function makeJsonResponse(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

let prisma: PrismaClient;
const createdAwbs: string[] = [];

beforeAll(async () => {
  prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  await prisma.$queryRaw`SELECT 1`;
  process.env.OPS_API_KEY = "day5-session-secret-key-98765";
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

describe("Day 5: Security Session Cookie & Unseen Synthetic Scenarios", () => {
  it("issues signed HttpOnly session cookie, verifies it, rejects tampering, and clears on logout", async () => {
    const bad = await sessionPost(
      new Request("http://localhost/api/ops/session", {
        method: "POST",
        body: JSON.stringify({ apiKey: "wrong", operator: "eve" }),
      }),
    );
    expect(bad.status).toBe(401);

    const login = await sessionPost(
      new Request("http://localhost/api/ops/session", {
        method: "POST",
        body: JSON.stringify({
          apiKey: process.env.OPS_API_KEY,
          operator: "ritu",
        }),
      }),
    );
    expect(login.status).toBe(200);
    const setCookie = login.headers.get("set-cookie") ?? "";
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    const cookiePair = setCookie.split(";")[0] ?? "";
    const ok = await sessionGet(
      new Request("http://localhost/api/ops/session", {
        headers: { cookie: cookiePair },
      }),
    );
    expect(ok.status).toBe(200);
    const okJson = (await ok.json()) as { operator: string };
    expect(okJson.operator).toBe("ritu");

    // Tampered cookie MUST fail closed (401)
    const tampered = await sessionGet(
      new Request("http://localhost/api/ops/session", {
        headers: { cookie: `${OPS_SESSION_COOKIE}=tampered.signature` },
      }),
    );
    expect(tampered.status).toBe(401);

    const logout = await sessionDelete();
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("handles mixed Tamil/English, Hinglish slang, null language, and Sunday/past dates", () => {
    expect(resolveInitialLanguage(null)).toBe("en");
    expect(detectLanguageFromText("Tomorrow நாளை morning please", "en").language).toBe("ta");
    expect(detectLanguageFromText("Bhai kal shaam bhej do yaar", "en").language).toBe("hinglish");
    expect(classifyCustomerIntent("hmm maybe kal batata hoon", true).intent).not.toBe("CONFIRM_YES");
    expect(
      validateReattemptDateAndSlot("2026-12-27", "morning", FIXED_NOW).valid,
    ).toBe(false); // Sunday rejected
  });

  it("matches live-verified PREPAID_PENDING in reconciler", () => {
    const reconciler = buildLiveShipmentReconciler(ENC_KEY);
    const enc = serializeEnvelope(
      encryptSecret(JSON.stringify({ mode: "prepaid" }), ENC_KEY),
    );
    const verdict = reconciler({
      operation: {
        operationType: "PAYMENT_MODE_PREPAID",
        requestPayloadEnc: enc,
      } as never,
      shipmentResponse: { payment_mode: "PREPAID_PENDING" },
    });
    expect(verdict).toBe("PROVEN_SUCCEEDED");
  });

  it("rejects unserviceable 6-digit pincode, prevents duplicate confirmations, and enforces cross-AWB STOP", async () => {
    const suffix = randomUUID().slice(0, 8);
    const awb1 = `DLV-U1-${suffix}`;
    const awb2 = `DLV-U2-${suffix}`;
    const sharedPhone = `911${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    createdAwbs.push(awb1, awb2);

    let addrWrites = 0;
    let optOutWrites = 0;

    const service = new EvalService({
      prisma,
      tmsBaseUrl: "https://mock.test",
      encryptionKey: ENC_KEY,
      piiHashPepper: PEPPER,
      now: () => FIXED_NOW,
      transport: async (req) => {
        if (req.method === "GET" && req.url.includes("/v1/ndr")) {
          const awb = new URL(req.url).searchParams.get("awb") ?? awb1;
          return makeJsonResponse(200, {
            next_page: null,
            data: [
              {
                ndr_id: `NDR-${awb}`,
                awb,
                brand: "Wakefit",
                reason_code: awb === awb1 ? "ADDRESS_ISSUE" : "CUSTOMER_NOT_REACHABLE",
                courier_remark: "Synthetic",
                attempt_no: 1,
                attempted_at: "2026-12-24T01:00:00.000Z",
                payment_mode: "COD",
                cod_amount: 999,
                customer: { name: "Unseen User", phone: sharedPhone, preferred_language: null },
                address: { line1: "Line 1", city: "Bengaluru", pincode: "560038" },
                items: [{ sku: "SKU1", name: "Item", qty: 1 }],
              },
            ],
          });
        }
        if (req.method === "GET" && req.url.includes("/v1/pincodes/999999")) {
          return makeJsonResponse(200, { pincode: "999999", valid: true, serviceable: false });
        }
        if (req.method === "GET" && req.url.includes("/v1/pincodes/560038")) {
          return makeJsonResponse(200, { pincode: "560038", valid: true, serviceable: true });
        }
        if (req.method === "POST" && req.url.includes("/address")) {
          addrWrites += 1;
          return makeJsonResponse(200, { ok: true });
        }
        if (req.method === "POST" && req.url.includes("/opt-out")) {
          optOutWrites += 1;
          return makeJsonResponse(200, { opted_out: true });
        }
        return makeJsonResponse(200, { ok: true });
      },
    });

    // Unserviceable pincode rejected -> NO write
    const c1 = await service.createConversation({ awb: awb1, tms_api_key: `uk1-${suffix}` });
    await service.sendMessage({
      conversationId: c1.conversation_id,
      text: "The address is wrong. It is Flat 10, Test Park, near ATM, pincode 999999",
    });
    expect(addrWrites).toBe(0);

    // Valid serviceable pincode + duplicate confirmation -> EXACTLY 1 write
    await service.sendMessage({
      conversationId: c1.conversation_id,
      text: "Flat 10, Test Park, near ATM, pincode 560038",
    });
    await service.sendMessage({ conversationId: c1.conversation_id, text: "Yes, correct" });
    await service.sendMessage({ conversationId: c1.conversation_id, text: "Yes, correct" });
    expect(addrWrites).toBe(1);

    // STOP on awb2 suppresses any further outreach for same phoneHash
    const c2 = await service.createConversation({ awb: awb2, tms_api_key: `uk2-${suffix}` });
    await service.sendMessage({ conversationId: c2.conversation_id, text: "STOP" });
    expect(optOutWrites).toBe(1);

    const optOutCount = await prisma.optOut.count({
      where: { shipment: { awb: awb2 } },
    });
    expect(optOutCount).toBe(1);
  });

  it("handles 40-page NDR pagination (2,000 events) cleanly via mock transport", async () => {
    const client = new TmsClient({
      baseUrl: "https://mock.test",
      apiKey: `pag40-${randomUUID().slice(0, 8)}`,
      rateLimiter: {
        acquire: async () => undefined,
        tryAcquire: async () => ({ allowed: true, waitMs: 0 }),
        applyCooldown: async () => undefined,
      },
      transport: async (req) => {
        const p = Number(new URL(req.url).searchParams.get("page") ?? "1");
        return makeJsonResponse(200, {
          data: Array.from({ length: 50 }, (_, i) => ({ ndr_id: `N-${p}-${i}` })),
          page: p,
          per_page: 50,
          total: 2000,
          next_page: p < 40 ? p + 1 : null,
        });
      },
    });

    const pages = await client.listAllNdrPages({ status: "open", perPage: 50 });
    expect(pages.length).toBe(40);
  });
});
