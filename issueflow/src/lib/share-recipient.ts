import { createHmac, timingSafeEqual } from "node:crypto";
import { runtimeEnv } from "@/lib/env";

/**
 * Proves a visitor passed a share link's gate (a listed email, an access code,
 * or both), without a server-side session table. The cookie holds the token's
 * hash, a fingerprint of the link's access code, and the verified email,
 * HMAC-signed with the app's own auth secret so it can't be forged. The
 * fingerprint means adding or changing a code invalidates older cookies.
 */
export function shareCookieName(tokenHash: string) {
  return `sf_${tokenHash.slice(0, 20)}`;
}

function sign(payload: string) {
  return createHmac("sha256", runtimeEnv.authSecret()).update(payload).digest("base64url");
}

export function signRecipientCookie(tokenHash: string, email: string, fingerprint = "-") {
  const payload = `${tokenHash}:${fingerprint}:${email.trim().toLowerCase()}`;
  return `${Buffer.from(payload, "utf8").toString("base64url")}.${sign(payload)}`;
}

/** Returns the verified email ("" for a code-only link) if the cookie is a valid signature for this exact link, else null. */
export function verifyRecipientCookie(cookieValue: string | undefined, tokenHash: string, fingerprint = "-"): string | null {
  if (!cookieValue) return null;
  const [payloadB64, signature] = cookieValue.split(".");
  if (!payloadB64 || !signature) return null;
  const payload = Buffer.from(payloadB64, "base64url").toString("utf8");
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const first = payload.indexOf(":");
  const second = payload.indexOf(":", first + 1);
  if (first < 0 || second < 0) return null;
  if (payload.slice(0, first) !== tokenHash || payload.slice(first + 1, second) !== fingerprint) return null;
  return payload.slice(second + 1);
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
