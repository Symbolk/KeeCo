-- Supplementary user messages remain durable without entering model context
-- until a subsequent tool invocation begins.
ALTER TABLE agent_run_inputs ADD COLUMN delivery_boundary text
  CHECK (delivery_boundary IS NULL OR delivery_boundary = 'tool');
