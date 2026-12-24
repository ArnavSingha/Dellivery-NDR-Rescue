import { NextResponse } from "next/server";
import { isEvalEndpointsEnabled } from "@/lib/env";
import { evalSendMessageRequestSchema } from "@/modules/eval/contracts";
import { getEvalService } from "@/modules/eval/runtime";
import { EvalHttpError } from "@/modules/eval/service";
import { logger } from "@/modules/security/logger";

/**
 * Exact Evaluation Contract:
 * POST /api/eval/conversations/{id}/messages
 * Request:  {"text":"..."}
 * Response: {"messages":[{"text":"..."}]}
 *
 * Synchronously waits until required agent actions and TMS writes complete.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isEvalEndpointsEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { id } = await context.params;
  if (!id || id.trim().length === 0) {
    return NextResponse.json(
      { error: "Invalid conversation id" },
      { status: 400 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = evalSendMessageRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload" },
      { status: 400 },
    );
  }

  try {
    const service = getEvalService();
    const result = await service.sendMessage({
      conversationId: id,
      text: parsed.data.text,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof EvalHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    logger.error("eval.conversations.message.error", {
      conversationId: id,
      err,
    });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
