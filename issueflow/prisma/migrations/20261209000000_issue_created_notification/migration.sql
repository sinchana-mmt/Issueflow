-- B5: admins are notified when an issue is created.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ISSUE_CREATED' BEFORE 'ASSIGNED';
