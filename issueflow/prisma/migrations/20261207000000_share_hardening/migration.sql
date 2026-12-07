-- Customers only see attachments that staff explicitly shared, plus their own uploads.
ALTER TABLE "Attachment" ADD COLUMN "shareable" BOOLEAN NOT NULL DEFAULT false;
-- Everything a customer uploaded through a share link stays visible to that customer.
UPDATE "Attachment" SET "shareable" = true WHERE "shareLinkId" IS NOT NULL;

-- Optional per-link access code, stored as "salt:scrypt-hash". NULL = no code required.
ALTER TABLE "ShareLink" ADD COLUMN "accessCodeHash" TEXT;
