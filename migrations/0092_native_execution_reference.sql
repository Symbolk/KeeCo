-- Preserve the applied 0091 checksum. Native Run identifiers are protocol
-- references; their ownership and lifecycle remain in the Run ledger.
ALTER TABLE agent_executions DROP CONSTRAINT agent_executions_native_run_id_fkey;
