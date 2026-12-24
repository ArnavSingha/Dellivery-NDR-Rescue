import { NextResponse } from "next/server";

/**
 * Webhook Ingress — DEFERRED.
 *
 * The published Dellivery mock TMS API documentation (https://d2fx6o52qv8n2b.cloudfront.net/)
 * does NOT define an authentication header, HMAC signing secret, or replay-protection
 * mechanism for `POST /v1/webhooks`.
 *
 * Per security policy, we do NOT invent a signature scheme and do NOT trust
 * unsigned external webhook payloads. Mandatory paginated polling of `GET /v1/ndr`
 * is used instead until TMS webhook signing is documented.
 */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "Webhook activation deferred: TMS webhook signature/authentication scheme is undocumented. Polling is active.",
    },
    { status: 501 },
  );
}
