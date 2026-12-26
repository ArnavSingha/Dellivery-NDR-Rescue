import { NextResponse } from "next/server";
import {
  ConversationStatus,
  LanguageCode,
  NdrReasonCode,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { authenticateOpsRequest, handleOpsError } from "@/modules/ops/auth";
import { OpsService } from "@/modules/ops/service";

const VALID_REASONS = new Set<string>(Object.values(NdrReasonCode));
const VALID_LANGUAGES = new Set<string>(Object.values(LanguageCode));
const VALID_STATES = new Set<string>(Object.values(ConversationStatus));

function parsePositiveInt(
  raw: string | null,
  fallback: number,
  name: string,
): { value: number } | { error: string } {
  if (raw === null || raw.trim() === "") return { value: fallback };
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { error: `Invalid ${name} parameter: must be a positive integer` };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return { error: `Invalid ${name} parameter: must be a positive integer` };
  }
  return { value: parsed };
}

function parseOptionalEnum<T extends string>(
  raw: string | null,
  validValues: Set<string>,
  name: string,
): { value: T | undefined } | { error: string } {
  if (raw === null || raw.trim() === "") return { value: undefined };
  const trimmed = raw.trim();
  if (!validValues.has(trimmed)) {
    return { error: `Invalid ${name} parameter: ${trimmed}` };
  }
  return { value: trimmed as T };
}

export async function GET(request: Request) {
  try {
    const principal = authenticateOpsRequest(request);
    const url = new URL(request.url);

    const reasonResult = parseOptionalEnum<NdrReasonCode>(
      url.searchParams.get("reason"),
      VALID_REASONS,
      "reason",
    );
    if ("error" in reasonResult) {
      return NextResponse.json({ error: reasonResult.error }, { status: 400 });
    }

    const languageResult = parseOptionalEnum<LanguageCode>(
      url.searchParams.get("language"),
      VALID_LANGUAGES,
      "language",
    );
    if ("error" in languageResult) {
      return NextResponse.json(
        { error: languageResult.error },
        { status: 400 },
      );
    }

    const stateResult = parseOptionalEnum<ConversationStatus>(
      url.searchParams.get("state"),
      VALID_STATES,
      "state",
    );
    if ("error" in stateResult) {
      return NextResponse.json({ error: stateResult.error }, { status: 400 });
    }

    const pageResult = parsePositiveInt(url.searchParams.get("page"), 1, "page");
    if ("error" in pageResult) {
      return NextResponse.json({ error: pageResult.error }, { status: 400 });
    }

    const perPageResult = parsePositiveInt(
      url.searchParams.get("per_page"),
      25,
      "per_page",
    );
    if ("error" in perPageResult) {
      return NextResponse.json(
        { error: perPageResult.error },
        { status: 400 },
      );
    }

    const env = getServerEnv();
    const service = new OpsService(prisma, env.CREDENTIAL_ENCRYPTION_KEY);

    const data = await service.listInbox(principal, {
      awb: url.searchParams.get("awb") ?? undefined,
      reasonCode: reasonResult.value,
      brandSlug: url.searchParams.get("brand") ?? undefined,
      language: languageResult.value,
      status: stateResult.value,
      takeoverOnly: url.searchParams.get("takeover") === "true",
      page: pageResult.value,
      perPage: perPageResult.value,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleOpsError(err);
  }
}
