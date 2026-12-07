-- Phase 4: saved filters had an API but no UI anywhere. Rows only held saved
-- issue-list query strings, so nothing of value is lost. The backup taken before
-- migrating keeps them if they are ever needed.
DROP TABLE IF EXISTS "SavedFilter";
