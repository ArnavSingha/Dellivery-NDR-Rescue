import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { authenticateOpsRequest, handleOpsError } from "@/modules/ops/auth";
import { OpsService } from "@/modules/ops/service";

export async function GET(request: Request) {
  try {
    const principal = authenticateOpsRequest(request);
    const env = getServerEnv();
    const service = new OpsService(prisma, env.CREDENTIAL_ENCRYPTION_KEY);
    const metrics = await service.getOverviewMetrics(principal);
    return NextResponse.json(metrics);
  } catch (err) {
    return handleOpsError(err);
  }
}
