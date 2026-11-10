-- RENAME preserves table identity, row IDs, data, grants and dependent references.
ALTER TABLE aaas_agent_requests RENAME TO feedback_records;
ALTER TABLE feedback_records RENAME CONSTRAINT aaas_agent_requests_pkey TO feedback_records_pkey;
ALTER TABLE feedback_records RENAME CONSTRAINT aaas_agent_requests_status_check TO feedback_records_status_check;
ALTER INDEX aaas_agent_requests_tenant_idx RENAME TO feedback_records_tenant_idx;
