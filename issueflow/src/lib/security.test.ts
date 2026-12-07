import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { csvCell, toCsv } from "@/lib/csv";
import { clientIp, rateLimit, rateLimitShare, resetRateLimitsForTests } from "@/lib/rate-limit";
import { accessCodeFingerprint, hashAccessCode, newAccessCode, normalizeAccessCode, verifyAccessCode } from "@/lib/share-code";
import { shareCookieName, signRecipientCookie, verifyRecipientCookie } from "@/lib/share-recipient";
import { assertProductionSecrets, BUILD_ONLY_SECRET, secretProblem } from "@/lib/startup-checks";
import { splitImportedDescription } from "@/lib/import-notes";

describe("csv export", () => {
  it("neutralises formula injection", () => {
    expect(csvCell("=1+1")).toBe(`"'=1+1"`);
    expect(csvCell("+SUM(A1)")).toBe(`"'+SUM(A1)"`);
    expect(csvCell("-2")).toBe(`"'-2"`);
    expect(csvCell("@cmd")).toBe(`"'@cmd"`);
    expect(csvCell("\tx")).toBe(`"'\tx"`);
    expect(csvCell("\rx")).toBe(`"'\rx"`);
  });

  it("leaves normal text alone and escapes quotes and newlines", () => {
    expect(csvCell("Printer down")).toBe(`"Printer down"`);
    expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
    expect(csvCell("line1\nline2")).toBe(`"line1\nline2"`);
    expect(csvCell(null)).toBe(`""`);
    expect(csvCell(new Date("2026-12-05T00:00:00.000Z"))).toBe(`"2026-12-05T00:00:00.000Z"`);
  });

  it("joins rows with CRLF", () => {
    expect(toCsv([["Title"], ["=1+1"]])).toBe(`"Title"\r\n"'=1+1"`);
  });
});

describe("rate limiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T00:00:00Z"));
    resetRateLimitsForTests();
  });
  afterEach(() => vi.useRealTimers());

  it("blocks after the limit and recovers when the window passes", () => {
    for (let i = 0; i < 3; i += 1) rateLimit("k", 3, 1000);
    expect(() => rateLimit("k", 3, 1000)).toThrow(/Too many requests/);
    vi.advanceTimersByTime(1001);
    expect(() => rateLimit("k", 3, 1000)).not.toThrow();
  });

  it("keeps visitors of the same link apart", () => {
    const a = new Request("http://x", { headers: { "x-forwarded-for": "1.1.1.1" } });
    const b = new Request("http://x", { headers: { "x-forwarded-for": "2.2.2.2" } });
    vi.stubEnv("TRUSTED_PROXY", "1");
    for (let i = 0; i < 2; i += 1) rateLimitShare(a, "share-verify", "tok", 2, 1000);
    expect(() => rateLimitShare(a, "share-verify", "tok", 2, 1000)).toThrow(/Too many requests/);
    expect(() => rateLimitShare(b, "share-verify", "tok", 2, 1000)).not.toThrow();
    vi.unstubAllEnvs();
  });

  it("only trusts X-Forwarded-For behind a proxy, and uses the entry the proxy appended", () => {
    const headers = new Headers({ "x-forwarded-for": "6.6.6.6, 9.9.9.9" });
    expect(clientIp(headers, false)).toBe("direct");
    expect(clientIp(headers, true)).toBe("9.9.9.9");
    expect(clientIp(new Headers(), true)).toBe("unknown");
  });

  it("forgets expired entries", () => {
    rateLimit("old", 1, 1000);
    vi.advanceTimersByTime(61_000);
    rateLimit("other", 1, 1000);
    // "old" was swept, so a new hit starts a fresh window instead of counting as the second.
    expect(() => rateLimit("old", 1, 1000)).not.toThrow();
  });
});

describe("share access codes", () => {
  it("generates an unambiguous 8 character code", () => {
    const code = newAccessCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });

  it("verifies case- and separator-insensitively and rejects a wrong code", () => {
    const stored = hashAccessCode("ABCD2345");
    expect(stored).not.toContain("ABCD2345");
    expect(verifyAccessCode("abcd-2345", stored)).toBe(true);
    expect(verifyAccessCode("ABCD2346", stored)).toBe(false);
    expect(normalizeAccessCode(" ab cd-23 ")).toBe("ABCD23");
  });
});

describe("share cookie", () => {
  beforeEach(() => vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(40)));
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips the verified email and rejects other links, tampering and changed codes", () => {
    const fp = accessCodeFingerprint(hashAccessCode("ABCD2345"));
    const cookie = signRecipientCookie("hashA", "Jane@Customer.com", fp);
    expect(verifyRecipientCookie(cookie, "hashA", fp)).toBe("jane@customer.com");
    expect(verifyRecipientCookie(cookie, "hashB", fp)).toBeNull();
    expect(verifyRecipientCookie(cookie, "hashA", accessCodeFingerprint(hashAccessCode("ZZZZ2222")))).toBeNull();
    expect(verifyRecipientCookie(cookie, "hashA")).toBeNull();
    expect(verifyRecipientCookie(`${cookie}x`, "hashA", fp)).toBeNull();
    expect(verifyRecipientCookie(undefined, "hashA", fp)).toBeNull();
  });

  it("supports a code-only link (empty email)", () => {
    const cookie = signRecipientCookie("hashA", "", "abc");
    expect(verifyRecipientCookie(cookie, "hashA", "abc")).toBe("");
    expect(shareCookieName("0123456789abcdef0123456789")).toBe("sf_0123456789abcdef0123");
  });
});

describe("production secret check", () => {
  it("rejects missing, short, placeholder and build-time secrets", () => {
    expect(secretProblem(undefined)).toMatch(/not set/);
    expect(secretProblem("short")).toMatch(/32 characters/);
    expect(secretProblem("replace-with-at-least-32-random-characters")).toMatch(/placeholder/);
    expect(secretProblem(BUILD_ONLY_SECRET)).toMatch(/build-time/);
    expect(secretProblem("q8Zr1mWp0xLk3VtYb6NcJd9HgFs4EaUo")).toBeNull();
  });

  it("refuses to start in production but not in development or during the build", () => {
    expect(() => assertProductionSecrets({ NODE_ENV: "production", BETTER_AUTH_SECRET: BUILD_ONLY_SECRET })).toThrow(/Refusing to start/);
    expect(() => assertProductionSecrets({ NODE_ENV: "production", BETTER_AUTH_SECRET: "q8Zr1mWp0xLk3VtYb6NcJd9HgFs4EaUo" })).not.toThrow();
    expect(() => assertProductionSecrets({ NODE_ENV: "development", BETTER_AUTH_SECRET: "short" })).not.toThrow();
    expect(() => assertProductionSecrets({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build", BETTER_AUTH_SECRET: "short" })).not.toThrow();
  });
});

describe("moving imported notes out of the description", () => {
  const imported = [
    "**Customer (as written):** Kaynes(K-01)",
    "**Contact person:** Arwin",
    "**Imported from Excel row:** 4 (Sl no 3)",
    "",
    "### Details",
    "Lot number not read",
    "",
    "### Solution",
    "Re-scan",
    "",
    "### Comments",
    "ERP issue",
  ].join("\n");

  it("keeps the issue text and moves the rest", () => {
    const split = splitImportedDescription(imported);
    expect(split?.description).toBe("### Details\nLot number not read");
    expect(split?.note).toContain("**Contact person:** Arwin");
    expect(split?.note).toContain("### Solution\nRe-scan");
    expect(split?.note).toContain("**Imported from Excel row:** 4");
    expect(split?.note).not.toContain("Lot number not read");
  });

  it("handles the legacy script format, keeping its Issue section", () => {
    const legacy = "**Site code(s):** K-01\n**Contact person:** Manjunatha\n**Legacy row:** 2 (Sl no 1)\n\n### Issue\nreceipt mismatch\n\n### Solution\nupdated db";
    const split = splitImportedDescription(legacy);
    expect(split?.description).toBe("### Issue\nreceipt mismatch");
    expect(split?.note).toContain("### Solution\nupdated db");
  });

  it("ignores descriptions that were not imported, so re-running is safe", () => {
    expect(splitImportedDescription("Just a normal description")).toBeNull();
    expect(splitImportedDescription(null)).toBeNull();
    const first = splitImportedDescription(imported);
    expect(splitImportedDescription(first?.description ?? "")).toBeNull();
  });
});
