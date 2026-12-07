-- D1: when the customer raised the issue. Existing rows take their createdAt
-- (older imports wrote the Excel date into createdAt, so this keeps it).
ALTER TABLE "Issue" ADD COLUMN "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "Issue" SET "reportedAt" = "createdAt";
CREATE INDEX "Issue_reportedAt_idx" ON "Issue"("reportedAt");

-- D2: branches (sites/plants) of a customer company.
CREATE TABLE "Branch" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Branch_companyId_code_key" ON "Branch"("companyId", "code");

ALTER TABLE "Branch" ADD CONSTRAINT "Branch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Nullable: existing issues have no branch.
ALTER TABLE "Issue" ADD COLUMN "branchId" TEXT;
CREATE INDEX "Issue_companyId_branchId_idx" ON "Issue"("companyId", "branchId");
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
