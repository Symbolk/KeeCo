-- Admission dependency belongs to the original inbox; no new task lifecycle.
ALTER TABLE delegation_inbox_orders ADD COLUMN preparation_waiting TEXT
  CHECK (preparation_waiting IS NULL OR preparation_waiting IN ('materials','tools'));
