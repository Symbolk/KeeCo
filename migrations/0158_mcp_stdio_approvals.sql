-- Forward migration 0158: stdio approvals on the installed-MCP owner (B06/V89).
--
-- A stdio MCP component (P13) approves an operator-declared executable identity
-- instead of an HTTP endpoint: the approval facts carry an OPTIONAL `transport`
-- object. Rows approved before this migration (and every HTTP approval) keep
-- their shape — `transport` absent means HTTP, exactly as the owner code reads
-- it. When `transport` IS present it must be the stdio identity declared by the
-- verified artifact bytes, and the endpoint fields must be empty: url = '',
-- addresses = [] and allowPrivateNetwork = false. The sealed material for a
-- stdio approval is the child's environment map (opaque ciphertext here), never
-- wire headers; the spawnable command itself lives ONLY in the composition
-- root's approved executable set, never in this row.
--
-- Existing rows: all HTTP (url set, no transport key) — the added constraint is
-- satisfied by the NOT facts ? 'transport' arm without touching them.

ALTER TABLE mcp_installed_approvals
  ADD CONSTRAINT mcp_installed_approval_transport CHECK (
    (
      NOT facts ? 'transport'
    ) OR (
      jsonb_typeof(facts->'transport') = 'object' AND
      facts->'transport'->>'kind' = 'stdio' AND
      length(facts->'transport'->>'executableId') > 0 AND
      length(facts->'transport'->>'executableId') <= 200 AND
      length(facts->'transport'->>'isolationProfile') > 0 AND
      length(facts->'transport'->>'isolationProfile') <= 200 AND
      facts->>'url' = '' AND
      jsonb_typeof(facts->'addresses') = 'array' AND
      jsonb_array_length(facts->'addresses') = 0 AND
      (facts->>'allowPrivateNetwork')::boolean IS FALSE
    )
  );
