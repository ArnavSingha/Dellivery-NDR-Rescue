import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { authenticateOpsRequest, handleOpsError } from "@/modules/ops/auth";
import { OpsService } from "@/modules/ops/service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const principal = authenticateOpsRequest(request);
    const { id } = await context.params;
    const env = getServerEnv();
    const service = new OpsService(prisma, env.CREDENTIAL_ENCRYPTION_KEY);
    const detail = await service.getConversationDetail(principal, id);
    return NextResponse.json(detail);
  } catch (err) {
    return handleOpsError(err);
  }
}
