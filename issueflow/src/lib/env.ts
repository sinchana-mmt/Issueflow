const env = process.env;

function required(name: string) {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}`);
  }
  return value;
}

function positiveInt(name: string, fallback: number) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number of 1 or more, not "${raw}"`);
  return value;
}

export const runtimeEnv = {
  databaseUrl: () => required("DATABASE_URL"),
  authSecret: () => required("BETTER_AUTH_SECRET"),
  // The exact origin used in the browser, port included. Everything that needs
  // the app's address (trusted origins, cookie security) derives from this.
  authUrl: () => required("BETTER_AUTH_URL"),
  secureCookies: () => runtimeEnv.authUrl().startsWith("https://"),
  // Set TRUSTED_PROXY=1 only when exactly one reverse proxy sits in front and
  // appends the client address to X-Forwarded-For.
  trustedProxy: () => env.TRUSTED_PROXY === "1",
  attachmentDir: () => env.ATTACHMENT_DIR || `${process.cwd()}/data/attachments`,
  backupDir: () => env.BACKUP_DIR || `${process.cwd()}/data/backups`,
  backupOffhostDir: () => env.BACKUP_OFFHOST_DIR || "",
  // Backups kept in BACKUP_DIR and in BACKUP_OFFHOST_DIR (each of the SQL dumps and attachment archives).
  backupKeep: () => positiveInt("BACKUP_KEEP", 7),
  backupOffhostKeep: () => positiveInt("BACKUP_OFFHOST_KEEP", 30),
  // The database is dumped every run; the full attachments archive only every N days.
  attachmentBackupDays: () => positiveInt("ATTACHMENT_BACKUP_DAYS", 7),
  // Optional total attachment size per company, in MB. Unset or 0 = unlimited.
  companyStorageLimitBytes: () => {
    const mb = Number(env.COMPANY_STORAGE_LIMIT_MB || 0);
    return Number.isFinite(mb) && mb > 0 ? Math.floor(mb * 1024 * 1024) : null;
  },
  reminderCron: () => env.REMINDER_CRON || "*/15 * * * *",
  backupCron: () => env.BACKUP_CRON || "15 2 * * *",
};
