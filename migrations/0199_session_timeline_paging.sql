-- Keyset pages and older pending interactions should not sort/scan the entire timeline.
CREATE INDEX IF NOT EXISTS session_items_timeline_idx
  ON session_items (tenant_id, session_id, through_seq);
CREATE INDEX IF NOT EXISTS session_items_actionable_idx
  ON session_items (tenant_id, session_id, through_seq)
  WHERE (kind='question' AND payload->>'status'='open')
     OR (kind='call' AND payload->'approval'->>'status'='pending');

-- Repair only the rebuildable projection. Original events and model inputs /
-- receipts remain in their authoritative ledgers. The folder applies the same
-- normalization on future rebuilds. Keep errors, usage and other metadata.
DO $$
DECLARE item record; detail jsonb;
BEGIN
  FOR item IN
    SELECT id, session_id, payload FROM session_items
    WHERE kind='call' AND payload->>'tool'='model.generate'
      AND jsonb_typeof(payload->'detail')='string'
      AND jsonb_typeof(payload->'callId')='string'
    FOR UPDATE
  LOOP
    BEGIN
      detail := (item.payload->>'detail')::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      CONTINUE;
    END;
    IF jsonb_typeof(detail) <> 'object' THEN CONTINUE; END IF;
    detail := detail || jsonb_build_object(
      'parameters', NULL, 'output', NULL,
      'inputRef', 'call:' || (item.payload->>'callId') || ':input',
      'outputRef', 'call:' || (item.payload->>'callId') || ':result');
    UPDATE session_items SET payload=jsonb_set(payload, '{detail}', to_jsonb(detail::text))
    WHERE id=item.id AND session_id=item.session_id;
  END LOOP;
END $$;
