-- Forward migration. Existing rows are mapped. Nothing is truncated.

UPDATE "user" SET "role" = 'HANDLER' WHERE "role" IN ('USER', 'MEMBER');

ALTER TABLE "Company" ADD COLUMN "compId" TEXT;
UPDATE "Company" SET "compId" = "key" WHERE "compId" IS NULL;
ALTER TABLE "Company" ALTER COLUMN "compId" SET NOT NULL;
CREATE UNIQUE INDEX "Company_compId_key" ON "Company"("compId");
ALTER TABLE "Company" ADD COLUMN "description" TEXT;
ALTER TABLE "Company" ADD COLUMN "contact" TEXT;
ALTER TABLE "Company" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "Company_archivedAt_idx" ON "Company"("archivedAt");

ALTER TABLE "Issue" ADD COLUMN "closedAt" TIMESTAMP(3);
ALTER TABLE "Issue" ADD COLUMN "escalatedToId" TEXT;
UPDATE "Issue" SET "closedAt" = "updatedAt" WHERE "status"::text = 'DONE';

DROP INDEX IF EXISTS "Issue_companyId_status_rank_idx";
DROP INDEX IF EXISTS "Issue_parentId_idx";

ALTER TABLE "Issue" DROP CONSTRAINT IF EXISTS "Issue_parentId_fkey";
ALTER TABLE "CompanyMember" DROP CONSTRAINT IF EXISTS "CompanyMember_companyId_fkey";
ALTER TABLE "CompanyMember" DROP CONSTRAINT IF EXISTS "CompanyMember_userId_fkey";
ALTER TABLE "IssueTag" DROP CONSTRAINT IF EXISTS "IssueTag_issueId_fkey";
ALTER TABLE "IssueTag" DROP CONSTRAINT IF EXISTS "IssueTag_tagId_fkey";
ALTER TABLE "Tag" DROP CONSTRAINT IF EXISTS "Tag_companyId_fkey";
ALTER TABLE "Dependency" DROP CONSTRAINT IF EXISTS "Dependency_issueId_fkey";
ALTER TABLE "Dependency" DROP CONSTRAINT IF EXISTS "Dependency_relatedId_fkey";
ALTER TABLE "Dependency" DROP CONSTRAINT IF EXISTS "Dependency_createdById_fkey";

DROP TABLE IF EXISTS "CompanyMember";
DROP TABLE IF EXISTS "IssueTag";
DROP TABLE IF EXISTS "Tag";
DROP TABLE IF EXISTS "Dependency";
DROP TYPE IF EXISTS "DependencyType";

ALTER TABLE "Issue" DROP COLUMN IF EXISTS "type";
ALTER TABLE "Issue" DROP COLUMN IF EXISTS "parentId";
ALTER TABLE "Issue" DROP COLUMN IF EXISTS "rank";
DROP TYPE IF EXISTS "IssueType";

ALTER TABLE "Issue" ALTER COLUMN "status" DROP DEFAULT;
CREATE TYPE "IssueStatus_new" AS ENUM ('OPEN', 'PENDING', 'IN_PROGRESS', 'CLOSED');
ALTER TABLE "Issue" ALTER COLUMN "status" TYPE "IssueStatus_new" USING (
  CASE "status"::text
    WHEN 'BACKLOG' THEN 'OPEN'
    WHEN 'TODO' THEN 'OPEN'
    WHEN 'IN_PROGRESS' THEN 'IN_PROGRESS'
    WHEN 'IN_REVIEW' THEN 'IN_PROGRESS'
    WHEN 'BLOCKED' THEN 'IN_PROGRESS'
    WHEN 'DONE' THEN 'CLOSED'
    ELSE 'OPEN'
  END::"IssueStatus_new"
);
DROP TYPE "IssueStatus";
ALTER TYPE "IssueStatus_new" RENAME TO "IssueStatus";
ALTER TABLE "Issue" ALTER COLUMN "status" SET DEFAULT 'OPEN';

ALTER TABLE "Issue" ALTER COLUMN "priority" DROP DEFAULT;
CREATE TYPE "Priority_new" AS ENUM ('P1', 'P2', 'P3', 'P4');
ALTER TABLE "Issue" ALTER COLUMN "priority" TYPE "Priority_new" USING (
  CASE "priority"::text
    WHEN 'CRITICAL' THEN 'P1'
    WHEN 'HIGH' THEN 'P2'
    WHEN 'MEDIUM' THEN 'P3'
    WHEN 'LOW' THEN 'P4'
    ELSE 'P3'
  END::"Priority_new"
);
DROP TYPE "Priority";
ALTER TYPE "Priority_new" RENAME TO "Priority";
ALTER TABLE "Issue" ALTER COLUMN "priority" SET DEFAULT 'P3';

ALTER TABLE "Issue" DROP CONSTRAINT IF EXISTS "Issue_companyId_fkey";
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_escalatedToId_fkey" FOREIGN KEY ("escalatedToId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Issue_companyId_status_idx" ON "Issue"("companyId", "status");
CREATE INDEX "Issue_escalatedToId_idx" ON "Issue"("escalatedToId");
CREATE INDEX "Issue_reporterId_idx" ON "Issue"("reporterId");
CREATE INDEX "Issue_closedAt_idx" ON "Issue"("closedAt");

ALTER TABLE "Comment" ADD COLUMN "authorName" TEXT;
UPDATE "Comment" AS c SET "authorName" = u."name" FROM "user" AS u WHERE u."id" = c."authorId";
UPDATE "Comment" SET "authorName" = 'Unknown' WHERE "authorName" IS NULL;
ALTER TABLE "Comment" ALTER COLUMN "authorName" SET NOT NULL;
ALTER TABLE "Comment" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "Comment" ADD COLUMN "shareLinkId" TEXT;
ALTER TABLE "Comment" DROP CONSTRAINT IF EXISTS "Comment_issueId_fkey";
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ActivityLog" ADD COLUMN "actorName" TEXT;
UPDATE "ActivityLog" AS a SET "actorName" = u."name" FROM "user" AS u WHERE u."id" = a."actorId";
UPDATE "ActivityLog" SET "actorName" = 'Unknown' WHERE "actorName" IS NULL;
ALTER TABLE "ActivityLog" ALTER COLUMN "actorName" SET NOT NULL;
ALTER TABLE "ActivityLog" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "ActivityLog" DROP CONSTRAINT IF EXISTS "ActivityLog_issueId_fkey";
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Attachment" ADD COLUMN "uploadedByName" TEXT;
UPDATE "Attachment" AS a SET "uploadedByName" = u."name" FROM "user" AS u WHERE u."id" = a."uploadedById";
UPDATE "Attachment" SET "uploadedByName" = 'Unknown' WHERE "uploadedByName" IS NULL;
ALTER TABLE "Attachment" ALTER COLUMN "uploadedByName" SET NOT NULL;
ALTER TABLE "Attachment" ALTER COLUMN "uploadedById" DROP NOT NULL;
ALTER TABLE "Attachment" ADD COLUMN "shareLinkId" TEXT;
ALTER TABLE "Attachment" DROP CONSTRAINT IF EXISTS "Attachment_issueId_fkey";
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Notification" DROP CONSTRAINT IF EXISTS "Notification_issueId_fkey";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'REASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ESCALATED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PRIORITY_CHANGED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'STATUS_CHANGED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CLOSED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'REOPENED';

CREATE TYPE "SharePermission" AS ENUM ('READ', 'COMMENT', 'UPLOAD');

CREATE TABLE "Assignment" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "fromUserId" TEXT,
    "toUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Assignment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Escalation" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "fromUserId" TEXT,
    "toUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Escalation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ShareLink" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "permission" "SharePermission" NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShareLink_tokenHash_key" ON "ShareLink"("tokenHash");
CREATE INDEX "ShareLink_companyId_idx" ON "ShareLink"("companyId");
CREATE INDEX "Assignment_issueId_createdAt_idx" ON "Assignment"("issueId", "createdAt");
CREATE INDEX "Escalation_issueId_createdAt_idx" ON "Escalation"("issueId", "createdAt");

ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Comment" ADD CONSTRAINT "Comment_shareLinkId_fkey" FOREIGN KEY ("shareLinkId") REFERENCES "ShareLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_shareLinkId_fkey" FOREIGN KEY ("shareLinkId") REFERENCES "ShareLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;
