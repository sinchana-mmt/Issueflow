-- Staff comments stay internal. Customer comments made through a share link are visible on that link.
ALTER TABLE "Comment" ADD COLUMN "internal" BOOLEAN NOT NULL DEFAULT true;
UPDATE "Comment" SET "internal" = false WHERE "shareLinkId" IS NOT NULL;
