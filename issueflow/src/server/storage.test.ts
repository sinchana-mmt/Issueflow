import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { actor } from "@/test/fixtures";
import type { PrismaMock } from "@/test/prisma-mock";
import { assertCompanyStorage } from "@/server/attachments";
import { backupStamp, runBackup } from "@/server/backup";
import { storageStatus } from "@/server/storage";

vi.mock("@/lib/prisma", async () => ({ prisma: (await import("@/test/prisma-mock")).createPrismaMock() }));

// pg_dump and tar are not in the test image: fake them by writing the output file they would create.
vi.mock("node:child_process", () => ({
  execFile: (command: string, args: string[], callback: (error: Error | null) => void) => {
    const target = command === "pg_dump" ? args[args.indexOf("--file") + 1] : args[args.indexOf("-czf") + 1];
    import("node:fs/promises").then((fsp) => fsp.writeFile(target, command)).then(() => callback(null), callback);
  },
}));

const db = prisma as unknown as PrismaMock;
let root = "";

beforeEach(async () => {
  vi.resetAllMocks();
  root = await fs.mkdtemp(path.join(os.tmpdir(), "issueflow-backup-"));
  vi.stubEnv("DATABASE_URL", "postgresql://x");
  vi.stubEnv("ATTACHMENT_DIR", path.join(root, "attachments"));
  vi.stubEnv("BACKUP_DIR", path.join(root, "backups"));
  vi.stubEnv("BACKUP_OFFHOST_DIR", path.join(root, "offhost"));
  vi.stubEnv("BACKUP_KEEP", "2");
  vi.stubEnv("BACKUP_OFFHOST_KEEP", "3");
  vi.stubEnv("ATTACHMENT_BACKUP_DAYS", "7");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

const list = async (folder: string) => (await fs.readdir(path.join(root, folder))).sort();
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 2, 15));

describe("runBackup", () => {
  it("stamps files with the time so two backups on one day do not collide", async () => {
    expect(backupStamp(new Date("2026-12-07T02:15:09.123Z"))).toBe("2026-12-07T02-15-09Z");
    await runBackup(new Date("2026-12-07T02:15:00Z"));
    await runBackup(new Date("2026-12-07T09:40:00Z"));
    expect((await list("backups")).filter((name) => name.endsWith(".sql"))).toEqual([
      "issueflow-2026-12-07T02-15-00Z.sql",
      "issueflow-2026-12-07T09-40-00Z.sql",
    ]);
  });

  it("refuses to overwrite an existing backup", async () => {
    await runBackup(day(7));
    await expect(runBackup(day(7))).rejects.toThrow(/already exists/);
  });

  it("dumps the database daily but archives attachments only every ATTACHMENT_BACKUP_DAYS", async () => {
    const results = [];
    for (let n = 1; n <= 9; n += 1) {
      const result = await runBackup(day(n));
      // Give the archive the date it would have had, so the age check sees real days.
      if (result.archivePath) await fs.utimes(result.archivePath, day(n), day(n));
      results.push(Boolean(result.archivePath));
    }
    expect(results).toEqual([true, false, false, false, false, false, false, true, false]);
  });

  it("keeps BACKUP_KEEP locally and BACKUP_OFFHOST_KEEP off-host, deleting the oldest", async () => {
    for (let n = 1; n <= 5; n += 1) await runBackup(day(n));
    const local = (await list("backups")).filter((name) => name.endsWith(".sql"));
    const offhost = (await list("offhost")).filter((name) => name.endsWith(".sql"));
    expect(local).toEqual(["issueflow-2026-12-04T02-15-00Z.sql", "issueflow-2026-12-05T02-15-00Z.sql"]);
    expect(offhost).toHaveLength(3);
    expect(offhost[0]).toBe("issueflow-2026-12-03T02-15-00Z.sql");
  });

  it("rejects a nonsense keep count instead of deleting everything", async () => {
    vi.stubEnv("BACKUP_KEEP", "0");
    await expect(runBackup(day(1))).rejects.toThrow(/BACKUP_KEEP must be a whole number/);
  });
});

describe("company storage limit", () => {
  it("is unlimited when COMPANY_STORAGE_LIMIT_MB is unset", async () => {
    await expect(assertCompanyStorage("i1", 10 * 1024 * 1024)).resolves.toBeUndefined();
    expect(db.attachment.aggregate).not.toHaveBeenCalled();
  });

  it("rejects an upload that would pass the company's total, with a clear message", async () => {
    vi.stubEnv("COMPANY_STORAGE_LIMIT_MB", "100");
    db.issue.findUnique.mockResolvedValue({ companyId: "c1" });
    db.attachment.aggregate.mockResolvedValue({ _sum: { sizeBytes: 95 * 1024 * 1024 } });
    await expect(assertCompanyStorage("i1", 4 * 1024 * 1024)).resolves.toBeUndefined();
    await expect(assertCompanyStorage("i1", 6 * 1024 * 1024)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("95.0 MB of 100 MB used"),
    });
    expect(db.attachment.aggregate.mock.calls[0][0].where).toEqual({ issue: { companyId: "c1" } });
  });
});

describe("storageStatus", () => {
  it("reports free space of the data folders to admins only", async () => {
    await fs.mkdir(path.join(root, "attachments"), { recursive: true });
    await fs.mkdir(path.join(root, "backups"), { recursive: true });
    const status = await storageStatus(actor("ADMIN"));
    expect(status.locations.map((item) => item.label)).toEqual(["Attachments", "Backups"]);
    expect(status.locations[0].totalBytes).toBeGreaterThan(0);
    expect(status.lowPercent).toBe(15);
    await expect(storageStatus(actor("HANDLER"))).rejects.toMatchObject({ status: 403 });
  });
});
