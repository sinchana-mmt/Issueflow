import { createServer } from "node:http";
import { PgBoss } from "pg-boss";
import { runtimeEnv } from "@/lib/env";
import { assertProductionSecrets } from "@/lib/startup-checks";
import { runBackup } from "@/server/backup";
import { prisma } from "@/lib/prisma";
import { runDueReminders } from "@/server/reminders";

async function main() {
  assertProductionSecrets();
  const boss = new PgBoss({ connectionString: runtimeEnv.databaseUrl(), schema: "pgboss" });
  boss.on("error", (error) => console.error(error));
  await boss.start();
  await boss.createQueue("due-reminders");
  await boss.createQueue("daily-backup");
  await boss.schedule("due-reminders", runtimeEnv.reminderCron(), {}, { tz: "UTC" });
  await boss.schedule("daily-backup", runtimeEnv.backupCron(), {}, { tz: "UTC" });
  await boss.work("due-reminders", async () => {
    const result = await runDueReminders();
    console.log("Due reminders", result);
  });
  await boss.work("daily-backup", async () => {
    const result = await runBackup();
    console.log("Backup written", result.sqlPath, result.archivePath ? `and ${result.archivePath}` : "(attachments archive not due)", result.pruned.length ? `pruned ${result.pruned.length}` : "");
  });
  const health = createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404);
    res.end(req.url === "/health" ? "ok" : "");
  });
  health.listen(8081, "0.0.0.0");
  console.log("IssueFlow worker started");
  const shutdown = async () => {
    await boss.stop();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
