import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { ConversationOrchestrator } from "@/modules/conversation/orchestrator";
import { createConfiguredLlmProvider } from "@/modules/language/openai-llm-provider";
import { TmsClient } from "@/modules/tms/client";
import { TmsOperationExecutor } from "@/modules/tms/operation-executor";
import { PostgresTmsRateLimiter } from "@/modules/tms/rate-limiter";
import { verifyChatToken } from "@/modules/chat/session";

const msgSchema = z.object({
  text: z.string().trim().min(1).max(2000),
});

export async function POST(request: Request) {
  const env = getServerEnv();
  const convId = verifyChatToken(
    request.headers.get("cookie"),
    env.CREDENTIAL_ENCRYPTION_KEY,
  );
  if (!convId) {
    return NextResponse.json(
      { error: "Chat session expired or missing" },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = msgSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  }

  // Safe synthetic demo transport (explicitly does NOT dispatch real couriers)
  const demoClient = new TmsClient({
    baseUrl: "https://demo-local.invalid",
    apiKey: "demo-synthetic-key",
    rateLimiter: new PostgresTmsRateLimiter(prisma),
    transport: async (req) => {
      if (req.url.includes("/v1/pincodes/")) {
        const pin = new URL(req.url).pathname.split("/").pop() ?? "";
        const serviceable = /^\d{6}$/.test(pin) && pin !== "999999";
        return {
          status: 200,
          headers: { get: () => null },
          text: async () => JSON.stringify({ pincode: pin, valid: true, serviceable }),
        };
      }
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ ok: true, demo: true }),
      };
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

  const turn = await orchestrator.handleCustomerMessage({
    conversationId: convId,
    text: parsed.data.text,
    tmsClient: demoClient,
  });

  return NextResponse.json({
    mode: "demo_synthetic",
    status: turn.status,
    language: turn.language,
    messages: turn.messages,
  });
}
