-- Preserve explicit human title choices even when text equals an automatic default.
ALTER TABLE sessions ADD COLUMN title_source text
  CHECK (title_source IN ('manual', 'requested', 'auto'));

-- Existing rename facts can establish provenance; unrecorded legacy titles keep
-- the compatibility heuristic. Never infer a person's choice from its wording.
WITH latest AS (
  SELECT DISTINCT ON (session_id) session_id, payload
  FROM session_events
  WHERE type = 'session.renamed'
  ORDER BY session_id, seq DESC
)
UPDATE sessions s SET title_source = latest.payload->>'source'
FROM latest
WHERE latest.session_id = s.id
  AND latest.payload->>'title' = s.title
  AND latest.payload->>'source' IN ('manual', 'requested', 'auto');
