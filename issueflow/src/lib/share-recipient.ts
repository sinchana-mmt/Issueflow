import { createHmac, timingSafeEqual } from "node:crypto";
import { runtimeEnv } from "@/lib/env";

/**
 * Proves a visitor verified one email against one specific share link,
 * without a server-side session table. The cookie holds the token's hash and
 * the verified email, HMAC-signed with the app's own auth secret so it can't
 * be forged — reusing BETTER_AUTH_SECRET avoids a second required env var,
 * and it never leaves the server either way.
 */
export function shareCookieName(tokenHash: string) {
  return `sf_${tokenHash.slice(0, 20)}`;
}

export function signRecipientCookie(tokenHash: string, email: string) {
  const payload = `${tokenHash}:${email.trim().toLowerCase()}`;
  const signature = createHmac("sha256", runtimeEnv.authSecret()).update(payload).digest("base64url");
  return `${Buffer.from(payload, "utf8").toString("base64url")}.${signature}`;
}

/** Returns the verified email if the cookie is a valid, unforged signature for this exact link. */
export function verifyRecipientCookie(cookieValue: string | undefined, tokenHash: string): string | null {
  if (!cookieValue) return null;
  const [payloadB64, signature] = cookieValue.split(".");
  if (!payloadB64 || !signature) return null;
  const payload = Buffer.from(payloadB64, "base64url").toString("utf8");
  const expected = createHmac("sha256", runtimeEnv.authSecret()).update(payload).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const separator = payload.indexOf(":");
  if (separator < 0) return null;
  const [linkHash, email] = [payload.slice(0, separator), payload.slice(separator + 1)];
  if (linkHash !== tokenHash) return null;
  return email;
}

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Parses a comma/newline/semicolon-separated block of emails into a deduped, validated list. */
export function parseRecipientEmails(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const email = part.trim().toLowerCase();
    if (email && emailShape.test(email)) seen.add(email);
  }
  return [...seen];
}
