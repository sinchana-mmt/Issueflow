import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import type { PrismaMock } from "@/test/prisma-mock";
import { readAttachmentForActor, readAttachmentForShare, saveAttachment } from "@/server/attachments";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));
vi.mock("node:fs/promises", () => ({
  default: { readFile: vi.fn(async () => Buffer.from("file")), mkdir: vi.fn(), writeFile: vi.fn(), unlink: vi.fn() },
}));

const db = prisma as unknown as PrismaMock;

function actor(role: Actor["role"], id = "u1"): Actor {
  return { id, name: "Ada", email: "ada@example.com", role, active: true };
}

const attachment = (issue: Partial<{ assigneeId: string | null; reporterId: string | null; escalatedToId: string | null }> = {}) => ({
  id: "att1",
  storedName: "stored.txt",
  fileName: "note.txt",
  mimeType: "text/plain",
  issue: { companyId: "companyX", assigneeId: null, reporterId: null, escalatedToId: null, ...issue },
});

beforeEach(() => vi.resetAllMocks());

describe("readAttachmentForActor", () => {
  it("lets any employee download, with no company grant needed", async () => {
    db.attachment.findUnique.mockResolvedValue(attachment());
    await expect(readAttachmentForActor(actor("VIEWER"), "att1")).resolves.toMatchObject({ file: { id: "att1" } });
    expect(db.companyAccess.findUnique).not.toHaveBeenCalled();
  });

  it("lets a handler with a company grant download", async () => {
    db.attachment.findUnique.mockResolvedValue(attachment());
    db.companyAccess.findUnique.mockResolvedValue({ id: "g" });
    await expect(readAttachmentForActor(actor("HANDLER"), "att1")).resolves.toMatchObject({ file: { id: "att1" } });
  });

  it("lets an issue participant download without a company grant", async () => {
    db.attachment.findUnique.mockResolvedValue(attachment({ assigneeId: "u1" }));
    await expect(readAttachmentForActor(actor("HANDLER"), "att1")).resolves.toBeDefined();
    expect(db.companyAccess.findUnique).not.toHaveBeenCalled();
  });

  it("lets admins download everything", async () => {
    db.attachment.findUnique.mockResolvedValue(attachment());
    await expect(readAttachmentForActor(actor("ADMIN"), "att1")).resolves.toBeDefined();
  });

  it("returns 404 for a missing attachment", async () => {
    db.attachment.findUnique.mockResolvedValue(null);
    await expect(readAttachmentForActor(actor("ADMIN"), "nope")).rejects.toMatchObject({ status: 404 });
  });
});

describe("readAttachmentForShare", () => {
  it("only matches shareable attachments on non-archived issues of the link's company", async () => {
    db.attachment.findFirst.mockResolvedValue({ id: "att1", storedName: "s.txt", fileName: "a.txt", mimeType: "text/plain" });
    await readAttachmentForShare("companyX", "att1");
    expect(db.attachment.findFirst).toHaveBeenCalledWith({
      where: { id: "att1", shareable: true, issue: { companyId: "companyX", archivedAt: null } },
    });
  });

  it("returns 404 for a staff-only attachment", async () => {
    db.attachment.findFirst.mockResolvedValue(null);
    await expect(readAttachmentForShare("companyX", "att1")).rejects.toMatchObject({ status: 404 });
  });
});

describe("saveAttachment", () => {
  const issue = { id: "i1", companyId: "c1", archivedAt: null, assigneeId: "u1", reporterId: null, escalatedToId: null, number: 1, company: { key: "ACME" } };

  beforeEach(() => {
    db.issue.findUnique.mockResolvedValue(issue);
    db.attachment.create.mockResolvedValue({});
    db.activityLog.create.mockResolvedValue({});
  });

  it("stores staff uploads as staff-only unless shared", async () => {
    await saveAttachment(actor("HANDLER"), "i1", new File(["hello"], "note.txt", { type: "text/plain" }));
    expect(db.attachment.create.mock.calls[0][0].data.shareable).toBe(false);
  });

  it("stores the upload as shareable when staff tick share with customer", async () => {
    await saveAttachment(actor("HANDLER"), "i1", new File(["hello"], "note.txt", { type: "text/plain" }), true);
    expect(db.attachment.create.mock.calls[0][0].data.shareable).toBe(true);
  });
});
