-- Additive migration: preserve identifiers, ownership and original create receipts.
ALTER TABLE personal_todos ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
ALTER TABLE personal_todos ADD COLUMN initial_payload TEXT NOT NULL DEFAULT '';
ALTER TABLE personal_todos ADD COLUMN activity TEXT NOT NULL DEFAULT '[]';
ALTER TABLE personal_todos ADD COLUMN comment_receipts TEXT NOT NULL DEFAULT '{}';
ALTER TABLE personal_todos ADD COLUMN series TEXT NOT NULL DEFAULT '{}';
ALTER TABLE personal_todos ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1));
