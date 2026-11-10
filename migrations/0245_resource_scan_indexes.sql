-- Bounded context anchor discovery and admission queue accounting.
CREATE INDEX session_items_compaction_anchor ON session_items(tenant_id,session_id,through_seq DESC)
  WHERE payload->>'compacted'='true';
CREATE INDEX session_inputs_pending_resource ON session_inputs(actor_type,actor_id)
  WHERE status IN ('queued','accepted','attached','runtime_received','applied','blocked');
