import { createHmac, timingSafeEqual } from "node:crypto";

export const CHAT_SESSION_COOKIE = "dellivery_chat_session";

export function signChatToken(conversationId: string, secret: string): string {
  const sig = createHmac("sha256", secret)
    .update(conversationId, "utf8")
    .digest("base64url");
  return `${conversationId}.${sig}`;
}

export function verifyChatToken(
  cookieHeader: string | null,
  secret: string,
): string | null {
  if (!cookieHeader) return null;
  let raw: string | null = null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === CHAT_SESSION_COOKIE && rest.length > 0) {
      raw = rest.join("=");
      break;
    }
  }
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = createHmac("sha256", secret)
    .update(parts[0], "utf8")
    .digest("base64url");
  const a = Buffer.from(parts[1], "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return parts[0];
}
