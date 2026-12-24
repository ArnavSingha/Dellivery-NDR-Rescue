import { NextResponse } from "next/server";
import { isEvalEndpointsEnabled } from "@/lib/env";
import { evalCreateConversationRequestSchema } from "@/modules/eval/contracts";
import { getEvalService } from "@/modules/eval/runtime";
import { EvalHttpError } from "@/modules/eval/service";
import { logger } from "@/modules/security/logger";

/**
 * Exact Evaluation Contract:
 * POST /api/eval/conversations
 * Request:  {"awb":"...","tms_api_key":"..."}
 * Response: {"conversation_id":"...","messages":[{"text":"..."}]}
 */
export async function POST(request: Request) {
  if (!isEvalEndpointsEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = evalCreateConversationRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload" },
      { status: 400 },
    );
  }

  try {
    const service = getEvalService();
    const result = await service.createConversation(parsed.data);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof EvalHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    logger.error("eval.conversations.create.error", {
      awb: parsed.data.awb,
      err,
    });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
