import { AppError } from "@/lib/errors";
import { runtimeEnv } from "@/lib/env";

const hits = new Map<string, { count: number; reset: number }>();
const SWEEP_EVERY_MS = 60_000;
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  for (const [key, entry] of hits) {
    if (entry.reset < now) hits.delete(key);
  }
}

export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  sweep(now);
  const current = hits.get(key);
  if (!current || current.reset < now) {
    hits.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  current.count += 1;
  if (current.count > limit) throw new AppError(429, "RATE_LIMITED", "Too many requests. Wait a moment and try again.");
}

/**
 * The client address, only trusted behind a proxy (TRUSTED_PROXY=1). The
 * rightmost X-Forwarded-For entry is the one our own proxy appended, so a
 * client cannot spoof it by sending its own header.
 */
export function clientIp(headers: Headers, trustedProxy = runtimeEnv.trustedProxy()) {
  if (!trustedProxy) return "direct";
  const parts = (headers.get("x-forwarded-for") || "").split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length > 0) return parts[parts.length - 1];
  return headers.get("x-real-ip")?.trim() || "unknown";
}

/** Limits per share link and per visitor, so one visitor cannot lock out everyone else on the link. */
export function rateLimitShare(request: Request, scope: string, token: string, limit: number, windowMs: number) {
  rateLimit(`${scope}:${token}:${clientIp(request.headers)}`, limit, windowMs);
}

export function resetRateLimitsForTests() {
  hits.clear();
  lastSweep = 0;
}
