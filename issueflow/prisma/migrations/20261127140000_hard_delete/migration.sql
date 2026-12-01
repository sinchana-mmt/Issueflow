-- Keep display names when an employee account is removed.
ALTER TABLE "Issue" ADD COLUMN "reporterName" TEXT NOT NULL DEFAULT '';
UPDATE "Issue" AS issue SET "reporterName" = employee.name FROM "user" AS employee WHERE employee.id = issue."reporterId";

ALTER TABLE "Assignment" ADD COLUMN "actorName" TEXT NOT NULL DEFAULT '';
UPDATE "Assignment" AS row SET "actorName" = employee.name FROM "user" AS employee WHERE employee.id = row."actorId";

ALTER TABLE "Escalation" ADD COLUMN "actorName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Escalation" ADD COLUMN "toName" TEXT NOT NULL DEFAULT '';
UPDATE "Escalation" AS row SET "actorName" = employee.name FROM "user" AS employee WHERE employee.id = row."actorId";
UPDATE "Escalation" AS row SET "toName" = employee.name FROM "user" AS employee WHERE employee.id = row."toUserId";

ALTER TABLE "AdminAudit" ADD COLUMN "actorName" TEXT NOT NULL DEFAULT '';
UPDATE "AdminAudit" AS row SET "actorName" = employee.name FROM "user" AS employee WHERE employee.id = row."actorId";

ALTER TABLE "Company" ALTER COLUMN "createdById" DROP NOT NULL;
ALTER TABLE "Company" DROP CONSTRAINT "Company_createdById_fkey";
ALTER TABLE "Company" ADD CONSTRAINT "Company_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Issue" ALTER COLUMN "reporterId" DROP NOT NULL;
ALTER TABLE "Issue" DROP CONSTRAINT "Issue_reporterId_fkey";
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Comment" DROP CONSTRAINT "Comment_authorId_fkey";
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ActivityLog" DROP CONSTRAINT "ActivityLog_actorId_fkey";
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Attachment" DROP CONSTRAINT "Attachment_uploadedById_fkey";
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Assignment" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "Assignment" DROP CONSTRAINT "Assignment_actorId_fkey";
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Escalation" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "Escalation" ALTER COLUMN "toUserId" DROP NOT NULL;
ALTER TABLE "Escalation" DROP CONSTRAINT "Escalation_actorId_fkey";
ALTER TABLE "Escalation" DROP CONSTRAINT "Escalation_toUserId_fkey";
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AdminAudit" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "AdminAudit" DROP CONSTRAINT "AdminAudit_actorId_fkey";
ALTER TABLE "AdminAudit" ADD CONSTRAINT "AdminAudit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ShareLink" ALTER COLUMN "createdById" DROP NOT NULL;
ALTER TABLE "ShareLink" DROP CONSTRAINT "ShareLink_createdById_fkey";
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Notification" DROP CONSTRAINT "Notification_issueId_fkey";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;
