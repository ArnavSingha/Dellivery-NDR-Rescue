import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { encryptSecret, serializeEnvelope } from "../../src/modules/security/crypto";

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

const OPS_KEY = process.env.OPS_API_KEY ?? "playwright-e2e-ops-key-123456";
const ENC_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY ?? randomBytes(32).toString("base64");

let prisma: PrismaClient;
let seededAwb = "";
let seededConvId = "";
let seededBrandId = "";

test.beforeAll(async () => {
  prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);
  seededAwb = `DLV-PW-${suffix}`;

  const brand = await prisma.brand.create({
    data: { name: `PWBrand-${suffix}`, slug: `pwbrand-${suffix}`.toLowerCase() },
  });
  seededBrandId = brand.id;

  const shipment = await prisma.shipment.create({
    data: {
      awb: seededAwb,
      brandId: brand.id,
      paymentMode: "COD",
      codAmount: 1299,
      itemSku: "SKU-PW",
      itemName: "Wireless Earbuds",
      customerNameEnc: serializeEnvelope(encryptSecret("PW Masked User", ENC_KEY)),
      customerPhoneEnc: serializeEnvelope(encryptSecret("9800012345", ENC_KEY)),
      customerPhoneHash: `pw-hash-${suffix}`,
      addressLine1Enc: serializeEnvelope(encryptSecret("PW Secret Lane 7", ENC_KEY)),
      addressCity: "Bengaluru",
      addressPincode: "560038",
    },
  });

  await prisma.shipmentTimelineEvent.create({
    data: {
      shipmentId: shipment.id,
      eventType: "NDR_INGESTED_BY_POLL",
      source: "worker",
      detailsMasked: { reasonCode: "CUSTOMER_NOT_REACHABLE" },
    },
  });

  const ndr = await prisma.ndrEvent.create({
    data: {
      externalNdrId: `NDR-PW-${suffix}`,
      shipmentId: shipment.id,
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      courierRemark: "Phone switched off",
      attemptNo: 1,
      attemptedAt: new Date(),
      source: "poll",
      tenantKeyHash: "pw-tenant",
    },
  });

  const conv = await prisma.conversation.create({
    data: {
      ndrEventId: ndr.id,
      isActive: true,
      source: "eval",
      totalCostInr: 0.7,
      state: {
        create: {
          status: "WAITING_FOR_CUSTOMER",
          detectedLanguage: "hinglish",
        },
      },
      messages: {
        create: [
          {
            sequenceNo: 1,
            direction: "OUTBOUND",
            senderType: "AGENT",
            language: "en",
            contentEnc: serializeEnvelope(
              encryptSecret("Hi! Please share a preferred date and slot.", ENC_KEY),
            ),
            maskedContent: "Hi! Please share a preferred date and slot.",
            intent: "GREETING",
          },
          {
            sequenceNo: 2,
            direction: "INBOUND",
            senderType: "CUSTOMER",
            language: "hinglish",
            contentEnc: serializeEnvelope(
              encryptSecret("Kal subah bhej do please", ENC_KEY),
            ),
            maskedContent: "Kal subah bhej do please",
            intent: "PROVIDE_REATTEMPT",
          },
        ],
      },
    },
  });
  seededConvId = conv.id;
});

test.afterAll(async () => {
  if (seededConvId) {
    const conv = await prisma.conversation.findUnique({
      where: { id: seededConvId },
      select: { ndrEventId: true },
    });
    if (conv) {
      await prisma.tmsOperation.deleteMany({ where: { ndrEventId: conv.ndrEventId } });
      await prisma.conversation.deleteMany({ where: { id: seededConvId } });
      await prisma.ndrEvent.deleteMany({ where: { id: conv.ndrEventId } });
    }
  }
  if (seededBrandId) {
    await prisma.shipment.deleteMany({ where: { brandId: seededBrandId } });
    await prisma.brand.deleteMany({ where: { id: seededBrandId } });
  }
  await prisma.$disconnect();
});

test("blocks unauthenticated Ops API requests with 401", async ({ request }) => {
  const res = await request.get("/api/ops/overview");
  expect(res.status()).toBe(401);
});

test("renders dashboard, KPIs, inbox search/filter, conversation viewer, takeover & release", async ({
  page,
}) => {
  // 1. Home page
  await page.goto("/");
  await expect(page.getByText("Dellivery NDR Rescue")).toBeVisible();
  await page.getByRole("link", { name: /Open Ops Desk Console/i }).click();

  // 2. Ops Overview Dashboard & KPI cards
  await expect(page).toHaveURL(/\/ops$/);
  await page.getByPlaceholder("Ops API key").fill(OPS_KEY);
  await page.getByRole("button", { name: "Load" }).click();
  await expect(page.getByText("Total NDRs")).toBeVisible();
  await expect(page.getByText("Rescue Actions Synced")).toBeVisible();
  await expect(page.getByText("Cost per Rescue")).toBeVisible();

  // 3. Shipment Inbox & AWB search + Reason filter
  await page.getByRole("link", { name: /Shipment Inbox/i }).click();
  await expect(page).toHaveURL(/\/ops\/inbox$/);
  await page.getByPlaceholder("Search AWB...").fill(seededAwb);
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await expect(page.getByText(seededAwb)).toBeVisible();

  // 4. Conversation Viewer, multilingual messages, PII masking & Shipment Timeline
  await page.getByRole("link", { name: /Inspect/i }).first().click();
  await expect(page).toHaveURL(new RegExp(`/ops/conversations/${seededConvId}`));
  await expect(page.getByText("Kal subah bhej do please")).toBeVisible();
  await expect(page.getByText("NDR_INGESTED_BY_POLL")).toBeVisible();
  // Ensure raw PII is NOT visible in UI
  await expect(page.getByText("PW Masked User")).toHaveCount(0);
  await expect(page.getByText("9800012345")).toHaveCount(0);
  await expect(page.getByText("PW Secret Lane 7")).toHaveCount(0);

  // 5. Human Takeover & Release to AI
  await page.getByRole("button", { name: "Take Over" }).click();
  await expect(page.getByRole("button", { name: "Release to AI" })).toBeVisible();
  await expect(page.getByText("HUMAN_TAKEOVER_LOCKED")).toBeVisible();

  await page.getByRole("button", { name: "Release to AI" }).click();
  await expect(page.getByRole("button", { name: "Take Over" })).toBeVisible();
  await expect(page.getByText("HUMAN_TAKEOVER_RELEASED_TO_AI")).toBeVisible();

  // 6. Responsive tablet viewport check
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.getByText(seededAwb)).toBeVisible();
});
