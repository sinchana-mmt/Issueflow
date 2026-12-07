import { runBackup } from "../src/server/backup";

runBackup()
  .then((result) => {
    console.log(result.sqlPath);
    console.log(result.archivePath ?? "Attachments archive not due (see ATTACHMENT_BACKUP_DAYS)");
    for (const file of result.pruned) console.log(`Deleted old backup ${file}`);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
