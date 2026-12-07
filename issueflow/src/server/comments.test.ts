import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import type { PrismaMock } from "@/test/prisma-mock";
import { addComment } from "@/server/comments";
import { findMentions } from "@/server/notifications";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

const db = prisma as unknown as PrismaMock;
const actor: Actor = { id: "author", name: "Author", email: "a@example.com", role: "HANDLER", active: true };

const issue = { id: "i1", companyId: "c1", archivedAt: null, number: 7, assigneeId: "author", reporterId: null, escalatedToId: "asha", company: { id: "c1", key: "ACME", name: "Acme", compId: "A", archivedAt: null } };

beforeEach(() => {
  vi.resetAllMocks();
  db.issue.findUnique.mockResolvedValue(issue);
  db.comment.create.mockResolvedValue({});
  db.activityLog.create.mockResolvedValue({});
  db.notification.create.mockResolvedValue({});
});

const notified = () => db.notification.create.mock.calls.map((call) => call[0].data).filter((data) => data.type === "MENTION").map((data) => data.userId);

describe("findMentions", () => {
  const people = [{ name: "Ann" }, { name: "Ann Lee" }, { name: "Ada Lovelace" }];

  it("matches multi-word names and does not also match a shorter name inside them", () => {
    expect(findMentions("ping @Ann Lee please", people).map((p) => p.name)).toEqual(["Ann Lee"]);
    expect(findMentions("@Ada Lovelace and @Ann", people).map((p) => p.name).sort()).toEqual(["Ada Lovelace", "Ann"]);
    expect(findMentions("email ann@example.com", people)).toEqual([]);
    expect(findMentions("@Annabel", people)).toEqual([]);
  });
});

describe("addComment mentions", () => {
  it("notifies only mentioned people who could open the issue", async () => {
    db.user.findMany.mockResolvedValue([
      { id: "boss", name: "Big Boss", role: "ADMIN" },
      { id: "asha", name: "Asha Rao", role: "HANDLER" },
      { id: "granted", name: "Gita Nair", role: "HANDLER" },
      { id: "outsider", name: "Omar Shah", role: "HANDLER" },
    ]);
    db.companyAccess.findMany.mockResolvedValue([{ userId: "granted" }]);
    await addComment(actor, "i1", { body: "@Big Boss @Asha Rao @Gita Nair @Omar Shah please look" });
    expect(notified().sort()).toEqual(["asha", "boss", "granted"]);
  });

  it("does nothing extra when nobody is mentioned", async () => {
    db.user.findMany.mockResolvedValue([{ id: "boss", name: "Big Boss", role: "ADMIN" }]);
    await addComment(actor, "i1", { body: "no mentions here" });
    expect(notified()).toEqual([]);
    expect(db.companyAccess.findMany).not.toHaveBeenCalled();
  });

  it("keeps staff comments internal by default", async () => {
    db.user.findMany.mockResolvedValue([]);
    await addComment(actor, "i1", { body: "hello" });
    expect(db.comment.create.mock.calls[0][0].data.internal).toBe(true);
  });
});
