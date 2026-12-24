import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { NdrReasonCode } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import {
  CHAT_SESSION_COOKIE,
  signChatToken,
  verifyChatToken,
} from "@/modules/chat/session";
import { ConversationOrchestrator } from "@/modules/conversation/orchestrator";
import { createConfiguredLlmProvider } from "@/modules/language/openai-llm-provider";
import {
  decryptSecret,
  deserializeEnvelope,
  encryptSecret,
  hmacPhoneHash,
  serializeEnvelope,
} from "@/modules/security/crypto";
import { TmsOperationExecutor } from "@/modules/tms/operation-executor";

const startChatSchema = z.object({
  reasonCode: z
    .enum([
      "CUSTOMER_NOT_REACHABLE",
      "ADDRESS_ISSUE",
      "FUTURE_DELIVERY_REQUESTED",
      "CUSTOMER_REFUSED",
      "COD_NOT_READY",
    ])
    .default("CUSTOMER_NOT_REACHABLE"),
  preferredLanguage: z.enum(["en", "hi", "ta"]).nullable().default(null),
});

export async function GET(request: Request) {
  const env = getServerEnv();
  const convId = verifyChatToken(
    request.headers.get("cookie"),
    env.CREDENTIAL_ENCRYPTION_KEY,
  );
  if (!convId) {
    return NextResponse.json({ active: false }, { status: 401 });
  }

  const conv = await prisma.conversation.findUnique({
    where: { id: convId },
    include: {
      state: { select: { status: true, detectedLanguage: true } },
      ndrEvent: {
        select: {
          reasonCode: true,
          shipment: {
            select: {
              awb: true,
              itemName: true,
              codAmount: true,
              brand: { select: { name: true } },
            },
          },
        },
      },
      messages: {
        orderBy: { sequenceNo: "asc" },
        select: {
          id: true,
          direction: true,
          senderType: true,
          maskedContent: true,
          createdAt: true,
        },
      },
    },
  });

  if (!conv || !conv.state) {
    return NextResponse.json({ active: false }, { status: 404 });
  }

  return NextResponse.json({
    active: true,
    mode: "demo_synthetic",
    awb: conv.ndrEvent.shipment.awb,
    brand: conv.ndrEvent.shipment.brand.name,
    itemName: conv.ndrEvent.shipment.itemName,
    codAmount: conv.ndrEvent.shipment.codAmount,
    reasonCode: conv.ndrEvent.reasonCode,
    status: conv.state.status,
    language: conv.state.detectedLanguage,
    messages: conv.messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      text: m.maskedContent,
      createdAt: m.createdAt,
    })),
  });
}

export async function POST(request: Request) {
  const env = getServerEnv();
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // Allow empty POST body to use defaults
  }

  const parsed = startChatSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid chat options" }, { status: 400 });
  }

  const suffix = randomUUID().slice(0, 8);
  const awb = `DLV-DEMO-${suffix}`;
  const brand = await prisma.brand.upsert({
    where: { slug: "demo-brand" },
    create: { name: "Wakefit (Demo)", slug: "demo-brand" },
    update: {},
  });

  const shipment = await prisma.shipment.create({
    data: {
      awb,
      brandId: brand.id,
      paymentMode: "COD",
      codAmount: 999,
      itemSku: "DEMO-SKU-1",
      itemName: "Orthopedic Pillow",
      customerNameEnc: serializeEnvelope(
        encryptSecret("Demo Customer", env.CREDENTIAL_ENCRYPTION_KEY),
      ),
      customerPhoneEnc: serializeEnvelope(
        encryptSecret(`90000${suffix.slice(0, 5)}`.replace(/\D/g, "1"), env.CREDENTIAL_ENCRYPTION_KEY),
      ),
      customerPhoneHash: hmacPhoneHash(`90000${suffix}`, env.PII_HASH_PEPPER),
      preferredLanguageRaw: parsed.data.preferredLanguage,
      addressLine1Enc: serializeEnvelope(
        encryptSecret("Demo Street 12", env.CREDENTIAL_ENCRYPTION_KEY),
      ),
      addressCity: "Bengaluru",
      addressPincode: "560038",
    },
  });

  const ndr = await prisma.ndrEvent.create({
    data: {
      externalNdrId: `NDR-DEMO-${suffix}`,
      shipmentId: shipment.id,
      reasonCode: parsed.data.reasonCode as NdrReasonCode,
      courierRemark: "Synthetic demo NDR event",
      attemptNo: 1,
      attemptedAt: new Date(),
      status: "OPEN",
      source: "demo_chat",
      tenantKeyHash: "demo-chat",
    },
  });

  const executor = new TmsOperationExecutor(prisma, {
    encryptionKey: env.CREDENTIAL_ENCRYPTION_KEY,
    workerId: "demo-chat",
  });
  const { provider } = createConfiguredLlmProvider();
  const orchestrator = new ConversationOrchestrator({
    prisma,
    encryptionKey: env.CREDENTIAL_ENCRYPTION_KEY,
    executor,
    llmProvider: provider,
  });

  const started = await orchestrator.startConversation({
    ndrEventId: ndr.id,
    source: "demo_chat",
  });

  // Return persisted masked greeting using decrypt safety check
  const msgs = await prisma.message.findMany({
    where: { conversationId: started.conversationId },
    orderBy: { sequenceNo: "asc" },
    select: {
      id: true,
      direction: true,
      contentEnc: true,
      createdAt: true,
    },
  });

  const token = signChatToken(
    started.conversationId,
    env.CREDENTIAL_ENCRYPTION_KEY,
  );
  const res = NextResponse.json({
    active: true,
    mode: "demo_synthetic",
    awb,
    brand: brand.name,
    itemName: shipment.itemName,
    codAmount: shipment.codAmount,
    reasonCode: ndr.reasonCode,
    status: started.response.status,
    language: started.response.language,
    messages: msgs.map((m) => ({
      id: m.id,
      direction: m.direction,
      text: decryptSecret(
        deserializeEnvelope(m.contentEnc),
        env.CREDENTIAL_ENCRYPTION_KEY,
      ),
      createdAt: m.createdAt,
    })),
  });
  res.cookies.set(CHAT_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 2 * 3600,
  });
  return res;
}
