import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { runtimeEnv } from "@/lib/env";

const SQL = /^issueflow-.*\.sql$/;
const ARCHIVE = /^attachments-.*\.tar\.gz$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    execFile(command, args, (error) => (error ? reject(error) : resolve()));
  });
}

/** Sortable file stamp with the time, so a manual backup never overwrites the nightly one: 2026-12-07T02-15-00Z. */
export function backupStamp(now = new Date()) {
  return now.toISOString().slice(0, 19).replace(/:/g, "-") + "Z";
}

/**
 * Nightly backup (also `npm run backup`).
 * - Dumps the database every run.
 * - Archives all attachments only when the newest archive is ATTACHMENT_BACKUP_DAYS old or more.
 * - Keeps BACKUP_KEEP of each kind in BACKUP_DIR and BACKUP_OFFHOST_KEEP in BACKUP_OFFHOST_DIR, deleting older ones.
 * The files hold password hashes and customer attachments: keep both folders private.
 */
export async function runBackup(now = new Date()) {
  const directory = runtimeEnv.backupDir();
  await fs.mkdir(directory, { recursive: true });
  await fs.mkdir(runtimeEnv.attachmentDir(), { recursive: true });
  const stamp = backupStamp(now);
  const sqlPath = path.join(directory, `issueflow-${stamp}.sql`);
  const archivePath = path.join(directory, `attachments-${stamp}.tar.gz`);
  for (const file of [sqlPath, archivePath]) {
    if (await exists(file)) throw new Error(`${file} already exists; refusing to overwrite a backup`);
  }

  await run("pg_dump", ["--clean", "--if-exists", "--no-owner", "--dbname", runtimeEnv.databaseUrl(), "--file", sqlPath]);
  const archiveDue = await attachmentArchiveDue(directory, now, runtimeEnv.attachmentBackupDays());
  if (archiveDue) await run("tar", ["-czf", archivePath, "-C", runtimeEnv.attachmentDir(), "."]);

  const keep = runtimeEnv.backupKeep();
  const pruned = [...(await prune(directory, SQL, keep)), ...(await prune(directory, ARCHIVE, keep))];

  const offhost = runtimeEnv.backupOffhostDir();
  if (offhost) {
    await fs.mkdir(offhost, { recursive: true });
    await fs.copyFile(sqlPath, path.join(offhost, path.basename(sqlPath)));
    if (archiveDue) await fs.copyFile(archivePath, path.join(offhost, path.basename(archivePath)));
    const offhostKeep = runtimeEnv.backupOffhostKeep();
    pruned.push(...(await prune(offhost, SQL, offhostKeep)), ...(await prune(offhost, ARCHIVE, offhostKeep)));
  }
  return { sqlPath, archivePath: archiveDue ? archivePath : null, offhost: offhost || null, pruned };
}

async function exists(file: string) {
  return fs.access(file).then(() => true, () => false);
}

/** True when no attachments archive exists or the newest is at least `days` old. */
async function attachmentArchiveDue(directory: string, now: Date, days: number) {
  const archives = (await fs.readdir(directory)).filter((name) => ARCHIVE.test(name));
  if (archives.length === 0) return true;
  const times = await Promise.all(archives.map(async (name) => (await fs.stat(path.join(directory, name))).mtimeMs));
  return now.getTime() - Math.max(...times) >= days * DAY_MS - 60 * 60 * 1000; // an hour of slack for cron drift
}

/** Deletes all but the newest `keep` files matching the pattern. Names sort by date, older stamps included. */
async function prune(directory: string, pattern: RegExp, keep: number) {
  const names = (await fs.readdir(directory)).filter((name) => pattern.test(name)).sort();
  const extra = names.slice(0, Math.max(0, names.length - keep));
  await Promise.all(extra.map((name) => fs.unlink(path.join(directory, name))));
  return extra.map((name) => path.join(directory, name));
}
