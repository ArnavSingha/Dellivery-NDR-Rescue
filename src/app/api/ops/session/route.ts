import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateOpsRequest,
  createOpsSessionToken,
  OPS_SESSION_COOKIE,
} from "@/modules/ops/auth";

const loginSchema = z.object({
  apiKey: z.string().min(1),
  operator: z.string().trim().min(1).max(80).default("ops-operator"),
});

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function GET(request: Request) {
  try {
    const principal = authenticateOpsRequest(request);
    return NextResponse.json({ authenticated: true, operator: principal.operator });
  } catch {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
}

export async function POST(request: Request) {
  const configuredKey = process.env.OPS_API_KEY;
  if (!configuredKey || configuredKey.trim().length < 8) {
    return NextResponse.json(
      { error: "Ops authentication not configured" },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success || !safeEqual(parsed.data.apiKey, configuredKey)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const token = createOpsSessionToken(
    { operator: parsed.data.operator },
    configuredKey,
  );
  const res = NextResponse.json({
    authenticated: true,
    operator: parsed.data.operator,
  });
  res.cookies.set(OPS_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 8 * 3600,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ authenticated: false });
  res.cookies.set(OPS_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}
