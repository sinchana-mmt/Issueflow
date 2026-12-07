import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/share/[token]/verify/route";
import { prisma } from "@/lib/prisma";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { hashAccessCode } from "@/lib/share-code";
import { hashShareToken } from "@/lib/share-token";
import type { PrismaMock } from "@/test/prisma-mock";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
// Customers have no session; keep better-auth (which reads env at import) out of this test.
vi.mock("@/lib/session", () => ({ getActor: async () => null, requireActor: async () => null }));

const db = prisma as unknown as PrismaMock;
const TOKEN = "tok";
const CODE = "ABCD2345";
const link = {
  id: "link1",
  companyId: "c1",
  tokenHash: hashShareToken(TOKEN),
  permission: "COMMENT",
  revokedAt: null,
  expiresAt: null,
  accessCodeHash: hashAccessCode(CODE),
  company: { id: "c1", key: "ACME", name: "Acme" },
  recipients: [{ email: "jane@customer.com" }],
};

function verify(body: unknown, ip = "203.0.113.9") {
  const request = new Request(`http://server:3001/api/share/${TOKEN}/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ token: TOKEN }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimitsForTests();
  vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("TRUSTED_PROXY", "1");
  vi.stubEnv("BETTER_AUTH_URL", "http://server:3001");
  db.shareLink.findUnique.mockResolvedValue(link);
});

describe("POST /api/share/[token]/verify with an access code", () => {
  it("rejects a wrong code, then rate limits the visitor", async () => {
    const wrong = await verify({ email: "jane@customer.com", code: "WRONG222" });
    expect(wrong.status).toBe(403);
    for (let i = 0; i < 9; i += 1) await verify({ email: "jane@customer.com", code: "WRONG222" });
    const limited = await verify({ email: "jane@customer.com", code: CODE });
    expect(limited.status).toBe(429);
    // Another visitor of the same link is not locked out.
    expect((await verify({ email: "jane@customer.com", code: CODE }, "198.51.100.7")).status).toBe(200);
  });

  it("opens over plain http with a non-Secure cookie", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "http://server:3001");
    const response = await verify({ email: "jane@customer.com", code: CODE });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") || "";
    expect(cookie).toMatch(/^sf_/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).not.toMatch(/Secure/i);
  });

  it("opens over https with a Secure cookie", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://support.example.com");
    const response = await verify({ email: "jane@customer.com", code: CODE });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/Secure/i);
  });
});
