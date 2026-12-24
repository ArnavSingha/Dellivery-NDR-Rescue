import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

export const OPS_SESSION_COOKIE = "dellivery_ops_session";

export interface OpsPrincipal {
  operator: string;
  brandSlug?: string; // Tenant scope derived from verified session/principal
}

export class OpsAuthError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "OpsAuthError";
    this.status = status;
  }
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function signSessionPayload(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadB64, "utf8").digest("base64url");
}

export function createOpsSessionToken(
  principal: OpsPrincipal,
  secret: string,
  ttlSeconds = 8 * 3600,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = JSON.stringify({
    operator: principal.operator,
    brandSlug: principal.brandSlug,
    exp,
  });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const sig = signSessionPayload(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

export function verifyOpsSessionToken(
  token: string,
  secret: string,
): OpsPrincipal | null {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expectedSig = signSessionPayload(parts[0], secret);
  if (!safeEqual(parts[1], expectedSig)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    ) as { operator?: string; brandSlug?: string; exp?: number };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (!parsed.operator) return null;
    return {
      operator: parsed.operator,
      brandSlug: parsed.brandSlug,
    };
  } catch {
    return null;
  }
}

function parseCookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name && rest.length > 0) {
      return rest.join("=");
    }
  }
  return null;
}

/**
 * Authenticates an Ops Desk API request via EITHER:
 * 1. Signed HttpOnly session cookie (`dellivery_ops_session`), OR
 * 2. Timing-safe `x-ops-api-key` header (server-to-server / automated tests).
 *
 * Fails closed: rejects with 401 when OPS_API_KEY is missing or auth fails.
 */
export function authenticateOpsRequest(request: Request): OpsPrincipal {
  const configuredKey = process.env.OPS_API_KEY;
  if (!configuredKey || configuredKey.trim().length < 8) {
    throw new OpsAuthError(
      401,
      "Ops authentication is not configured (OPS_API_KEY missing)",
    );
  }

  // 1. Check signed HttpOnly cookie first
  const cookieToken = parseCookieValue(
    request.headers.get("cookie"),
    OPS_SESSION_COOKIE,
  );
  if (cookieToken) {
    const verified = verifyOpsSessionToken(cookieToken, configuredKey);
    if (verified) return verified;
    throw new OpsAuthError(401, "Invalid or expired ops session");
  }

  // 2. Fallback to explicit header key (timing-safe)
  const provided = request.headers.get("x-ops-api-key") ?? "";
  if (!provided || !safeEqual(provided, configuredKey)) {
    throw new OpsAuthError(401, "Unauthorized");
  }

  const operatorRaw = request.headers.get("x-ops-operator")?.trim();
  const operator =
    operatorRaw && operatorRaw.length > 0
      ? operatorRaw.slice(0, 80)
      : "ops-operator";

  return { operator };
}

export function handleOpsError(err: unknown): NextResponse {
  if (err instanceof OpsAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const msg = err instanceof Error ? err.message : "Internal server error";
  if (msg.startsWith("NOT_FOUND:")) {
    return NextResponse.json({ error: msg.slice(10).trim() }, { status: 404 });
  }
  if (msg.startsWith("CONFLICT:")) {
    return NextResponse.json({ error: msg.slice(9).trim() }, { status: 409 });
  }
  if (msg.startsWith("FORBIDDEN:")) {
    return NextResponse.json({ error: msg.slice(10).trim() }, { status: 403 });
  }
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
