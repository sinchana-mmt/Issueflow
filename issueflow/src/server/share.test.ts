import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { hashShareToken } from "@/lib/share-token";
import { accessCodeFingerprint, hashAccessCode } from "@/lib/share-code";
import { signRecipientCookie } from "@/lib/share-recipient";
import type { PrismaMock } from "@/test/prisma-mock";
import { createShareLink, shareComment, shareIssue, shareIssueList, shareUpload, verifyShareVisitor, withShareGate } from "@/server/share";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));
vi.mock("node:fs/promises", () => ({
  default: { readFile: vi.fn(), mkdir: vi.fn(), writeFile: vi.fn(), unlink: vi.fn() },
}));

const jar: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar[name] ? { value: jar[name] } : undefined) }),
}));

const db = prisma as unknown as PrismaMock;
const admin: Actor = { id: "admin", name: "Admin", email: "a@example.com", role: "ADMIN", active: true };
const handler: Actor = { ...admin, id: "h", role: "HANDLER" };
const TOKEN = "tok";
const CODE = "ABCD2345";

type LinkOptions = { recipients?: string[]; code?: string; permission?: string };
function link({ recipients = [], code, permission = "UPLOAD" }: LinkOptions = {}) {
  return {
    id: "link1",
    companyId: "c1",
    tokenHash: hashShareToken(TOKEN),
    permission,
    revokedAt: null,
    expiresAt: null,
    accessCodeHash: code ? hashAccessCode(code) : null,
    company: { id: "c1", key: "ACME", name: "Acme" },
    recipients: recipients.map((email) => ({ email })),
  };
}

function passGate(l: ReturnType<typeof link>, email: string) {
  jar[`sf_${l.tokenHash.slice(0, 20)}`] = signRecipientCookie(l.tokenHash, email, accessCodeFingerprint(l.accessCodeHash));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(40));
  for (const key of Object.keys(jar)) delete jar[key];
  db.adminAudit.create.mockResolvedValue({});
  db.user.findUnique.mockResolvedValue({ name: "Admin" });
});

describe("createShareLink", () => {
  beforeEach(() => {
    db.company.findUnique.mockResolvedValue({ id: "c1", key: "ACME" });
    db.shareLink.create.mockImplementation(async ({ data }) => ({ id: "link1", permission: data.permission, expiresAt: null }));
  });

  it("generates an access code, shows it once and stores only its hash", async () => {
    const result = await createShareLink(admin, "c1", { permission: "READ", accessCode: true });
    expect(result.accessCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const stored = db.shareLink.create.mock.calls[0][0].data.accessCodeHash as string;
    expect(stored).toBeTruthy();
    expect(stored).not.toContain(result.accessCode as string);
  });

  it("creates a link without a code by default", async () => {
    const result = await createShareLink(admin, "c1", { permission: "READ" });
    expect(result.accessCode).toBeNull();
    expect(db.shareLink.create.mock.calls[0][0].data.accessCodeHash).toBeNull();
  });

  it("is admin only", async () => {
    await expect(createShareLink(handler, "c1", { permission: "READ" })).rejects.toMatchObject({ status: 403 });
  });
});

describe("verifyShareVisitor", () => {
  it("rejects a wrong code and accepts the right one", async () => {
    db.shareLink.findUnique.mockResolvedValue(link({ code: CODE }));
    await expect(verifyShareVisitor(TOKEN, { code: "WRONG222" })).rejects.toMatchObject({ status: 403 });
    await expect(verifyShareVisitor(TOKEN, {})).rejects.toMatchObject({ status: 403 });
    await expect(verifyShareVisitor(TOKEN, { code: "abcd-2345" })).resolves.toMatchObject({ cookieName: expect.stringMatching(/^sf_/) });
  });

  it("needs both the listed email and the code when a link has both", async () => {
    db.shareLink.findUnique.mockResolvedValue(link({ recipients: ["jane@customer.com"], code: CODE }));
    await expect(verifyShareVisitor(TOKEN, { email: "jane@customer.com" })).rejects.toMatchObject({ status: 403 });
    await expect(verifyShareVisitor(TOKEN, { code: CODE })).rejects.toMatchObject({ status: 403 });
    await expect(verifyShareVisitor(TOKEN, { email: "eve@other.com", code: CODE })).rejects.toMatchObject({ status: 403 });
    await expect(verifyShareVisitor(TOKEN, { email: "Jane@Customer.com", code: CODE })).resolves.toBeDefined();
  });

  it("rejects an email that is not on the list", async () => {
    db.shareLink.findUnique.mockResolvedValue(link({ recipients: ["jane@customer.com"] }));
    await expect(verifyShareVisitor(TOKEN, { email: "eve@other.com" })).rejects.toMatchObject({ status: 403 });
  });
});

describe("share access gate", () => {
  it("blocks a gated link until the visitor passes it, and reports what the form must ask for", async () => {
    db.shareLink.findUnique.mockResolvedValue(link({ recipients: ["jane@customer.com"], code: CODE }));
    db.issue.findMany.mockResolvedValue([]);
    await expect(shareIssueList(TOKEN)).rejects.toMatchObject({ status: 401, code: "RECIPIENT_REQUIRED" });
    const gated = await withShareGate(TOKEN, () => shareIssueList(TOKEN));
    expect(gated).toEqual({ gate: { needsEmail: true, needsCode: true } });
  });

  it("lets a visitor through with a valid cookie, but not after the code changes", async () => {
    const l = link({ recipients: ["jane@customer.com"], code: CODE });
    db.shareLink.findUnique.mockResolvedValue(l);
    db.issue.findMany.mockResolvedValue([]);
    passGate(l, "jane@customer.com");
    await expect(shareIssueList(TOKEN)).resolves.toMatchObject({ issues: [] });
    db.shareLink.findUnique.mockResolvedValue({ ...l, accessCodeHash: hashAccessCode("NEWC0DE2") });
    await expect(shareIssueList(TOKEN)).rejects.toMatchObject({ status: 401 });
  });

  it("keeps open links open", async () => {
    db.shareLink.findUnique.mockResolvedValue(link());
    db.issue.findMany.mockResolvedValue([]);
    await expect(shareIssueList(TOKEN)).resolves.toBeDefined();
  });

  it("refuses a link whose company is archived, and works again once it is restored", async () => {
    const l = link();
    db.issue.findMany.mockResolvedValue([]);
    db.shareLink.findUnique.mockResolvedValue({ ...l, company: { ...l.company, archivedAt: new Date() } });
    await expect(shareIssueList(TOKEN)).rejects.toMatchObject({ status: 403 });
    db.shareLink.findUnique.mockResolvedValue({ ...l, company: { ...l.company, archivedAt: null } });
    await expect(shareIssueList(TOKEN)).resolves.toBeDefined();
  });
});

describe("shareIssue", () => {
  const found = { id: "i1", number: 1, title: "T", description: null, status: "OPEN", priority: "P3", updatedAt: new Date(), company: { key: "ACME", name: "Acme" }, assignee: null, comments: [], attachments: [] };

  it("only loads non-archived issues, public comments and shareable attachments", async () => {
    db.shareLink.findUnique.mockResolvedValue(link());
    db.issue.findFirst.mockResolvedValue(found);
    await shareIssue(TOKEN, "i1");
    const args = db.issue.findFirst.mock.calls[0][0];
    expect(args.where).toEqual({ id: "i1", companyId: "c1", archivedAt: null });
    expect(args.include.comments.where).toEqual({ internal: false });
    expect(args.include.attachments.where).toEqual({ shareable: true });
  });

  it("returns 404 for an archived or missing issue", async () => {
    db.shareLink.findUnique.mockResolvedValue(link());
    db.issue.findFirst.mockResolvedValue(null);
    await expect(shareIssue(TOKEN, "i1")).rejects.toMatchObject({ status: 404 });
  });

  it("does not ask for a name when the verified email is recorded", async () => {
    const l = link({ recipients: ["jane@customer.com"] });
    db.shareLink.findUnique.mockResolvedValue(l);
    db.issue.findFirst.mockResolvedValue(found);
    passGate(l, "jane@customer.com");
    expect((await shareIssue(TOKEN, "i1")).askName).toBe(false);
  });
});

describe("customer comments and uploads", () => {
  const issue = { id: "i1", number: 1, companyId: "c1", archivedAt: null, assigneeId: null, reporterId: null, escalatedToId: null, company: { key: "ACME" } };

  beforeEach(() => {
    db.issue.findFirst.mockResolvedValue(issue);
    db.comment.create.mockResolvedValue({});
    db.activityLog.create.mockResolvedValue({});
    db.attachment.create.mockResolvedValue({});
    db.issue.findUnique.mockResolvedValue(issue);
  });

  it("uses the verified email as the author and ignores a typed name", async () => {
    const l = link({ recipients: ["jane@customer.com"] });
    db.shareLink.findUnique.mockResolvedValue(l);
    passGate(l, "jane@customer.com");
    await shareComment(TOKEN, "i1", { body: "hello", authorName: "The CEO" });
    expect(db.comment.create.mock.calls[0][0].data).toMatchObject({ authorName: "jane@customer.com", internal: false });
  });

  it("uses the typed name on an open link", async () => {
    db.shareLink.findUnique.mockResolvedValue(link());
    await shareComment(TOKEN, "i1", { body: "hello", authorName: "Sam" });
    expect(db.comment.create.mock.calls[0][0].data.authorName).toBe("Sam");
  });

  it("marks customer uploads shareable and attributes them to the verified email", async () => {
    const l = link({ recipients: ["jane@customer.com"] });
    db.shareLink.findUnique.mockResolvedValue(l);
    passGate(l, "jane@customer.com");
    await shareUpload(TOKEN, "i1", new File(["hello"], "note.txt", { type: "text/plain" }), "The CEO");
    expect(db.attachment.create.mock.calls[0][0].data).toMatchObject({ shareable: true, uploadedByName: "jane@customer.com" });
  });

  it("rejects comments on a read-only link", async () => {
    db.shareLink.findUnique.mockResolvedValue(link({ permission: "READ" }));
    await expect(shareComment(TOKEN, "i1", { body: "hi" })).rejects.toMatchObject({ status: 403 });
  });
});
