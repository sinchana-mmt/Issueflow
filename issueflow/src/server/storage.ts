import fs from "node:fs/promises";
import { runtimeEnv } from "@/lib/env";
import { hasFullCompanyAccess, type Actor } from "@/lib/permissions";
import { forbidden } from "@/lib/errors";

/** Below this share of free space the admin banner appears. */
export const LOW_SPACE_PERCENT = 15;

export type StorageLocation = { label: string; path: string; freeBytes: number; totalBytes: number; freePercent: number; low: boolean };

/** Free space on the disk holding a folder. null when the folder cannot be read (not mounted, no permission). */
export async function diskSpace(label: string, path: string): Promise<StorageLocation | null> {
  try {
    const stats = await fs.statfs(path);
    const totalBytes = stats.blocks * stats.bsize;
    const freeBytes = stats.bavail * stats.bsize;
    const freePercent = totalBytes > 0 ? Math.round((freeBytes / totalBytes) * 1000) / 10 : 100;
    return { label, path, freeBytes, totalBytes, freePercent, low: freePercent < LOW_SPACE_PERCENT };
  } catch {
    return null;
  }
}

/**
 * Free space for the attachment and backup folders. Admins only: the paths and
 * sizes are not for everyone, and /api/health stays public without details.
 */
export async function storageStatus(actor: Actor) {
  if (!hasFullCompanyAccess(actor)) throw forbidden();
  const folders: [string, string][] = [
    ["Attachments", runtimeEnv.attachmentDir()],
    ["Backups", runtimeEnv.backupDir()],
  ];
  const offhost = runtimeEnv.backupOffhostDir();
  if (offhost) folders.push(["Off-host backups", offhost]);
  const locations = (await Promise.all(folders.map(([label, path]) => diskSpace(label, path)))).filter((item): item is StorageLocation => item !== null);
  return { lowPercent: LOW_SPACE_PERCENT, low: locations.filter((item) => item.low), locations };
}
