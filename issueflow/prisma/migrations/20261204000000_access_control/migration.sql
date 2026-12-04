-- Per-employee company access, and email-gated share-link recipients.

CREATE TABLE "CompanyAccess" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyAccess_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyAccess_userId_companyId_key" ON "CompanyAccess"("userId", "companyId");
CREATE INDEX "CompanyAccess_companyId_idx" ON "CompanyAccess"("companyId");

ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ShareLinkRecipient" (
    "id" TEXT NOT NULL,
    "shareLinkId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareLinkRecipient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShareLinkRecipient_shareLinkId_email_key" ON "ShareLinkRecipient"("shareLinkId", "email");

ALTER TABLE "ShareLinkRecipient" ADD CONSTRAINT "ShareLinkRecipient_shareLinkId_fkey" FOREIGN KEY ("shareLinkId") REFERENCES "ShareLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Grandfather in existing access: every active HANDLER/VIEWER keeps seeing
-- every company that exists today. Company access is now default-deny going
-- forward (new companies, new employees), but this upgrade does not silently
-- lock anyone already using the system out of what they could already see.
INSERT INTO "CompanyAccess" ("id", "userId", "companyId", "createdAt")
SELECT gen_random_uuid()::text, u.id, c.id, CURRENT_TIMESTAMP
FROM "user" u
CROSS JOIN "Company" c
WHERE u.role IN ('HANDLER', 'VIEWER') AND u.active = true
ON CONFLICT ("userId", "companyId") DO NOTHING;
