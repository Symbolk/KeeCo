-- Project memory uses the same versioned records and command receipts as other scopes.
-- Existing records and revision history remain intact.
ALTER TABLE memory_records DROP CONSTRAINT memory_records_scope_kind_check;
ALTER TABLE memory_records ADD CONSTRAINT memory_records_scope_kind_check
  CHECK (scope_kind IN ('global', 'team', 'personal', 'agent', 'project'));

-- Exactly one live Markdown document per project.
CREATE UNIQUE INDEX memory_project_document ON memory_records(scope_id)
  WHERE scope_kind='project' AND NOT deleted;
