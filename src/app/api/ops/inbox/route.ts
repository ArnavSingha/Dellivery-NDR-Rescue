import { NextResponse } from "next/server";
import type {
  ConversationStatus,
  LanguageCode,
  NdrReasonCode,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { authenticateOpsRequest, handleOpsError } from "@/modules/ops/auth";
import { OpsService } from "@/modules/ops/service";

export async function GET(request: Request) {
  try {
    const principal = authenticateOpsRequest(request);
    const url = new URL(request.url);
    const env = getServerEnv();
    const service = new OpsService(prisma, env.CREDENTIAL_ENCRYPTION_KEY);

    const data = await service.listInbox(principal, {
      awb: url.searchParams.get("awb") ?? undefined,
      reasonCode: (url.searchParams.get("reason") as NdrReasonCode) || undefined,
      brandSlug: url.searchParams.get("brand") ?? undefined,
      language: (url.searchParams.get("language") as LanguageCode) || undefined,
      status: (url.searchParams.get("state") as ConversationStatus) || undefined,
      takeoverOnly: url.searchParams.get("takeover") === "true",
      page: Number(url.searchParams.get("page") ?? 1),
      perPage: Number(url.searchParams.get("per_page") ?? 25),
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleOpsError(err);
  }
}
