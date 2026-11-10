-- Forward migration 0048: MCP runtime intent facts.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P25d-mcp-schema.sql; depends on 0012.

-- Candidate only. Apply on the application's configured search_path; no global schema.
CREATE TABLE mcp_intents (
  id text PRIMARY KEY,
  identity text NOT NULL UNIQUE,
  request_digest text NOT NULL,
  facts jsonb NOT NULL,
  CONSTRAINT mcp_intent_required CHECK (
    jsonb_typeof(facts) = 'object' AND
    facts ?& ARRAY['id','identity','requestDigest','scope','connectionId','connectionRevision',
      'runId','callId','attemptId','generation','state','sendAttempts','round','cancelRequested',
      'result','failure','createdAt','updatedAt','wireRequestIds'] AND
    jsonb_typeof(facts->'scope') = 'array' AND jsonb_array_length(facts->'scope') = 4 AND
    jsonb_typeof(facts->'state') = 'string' AND jsonb_typeof(facts->'generation') = 'number' AND
    jsonb_typeof(facts->'sendAttempts') = 'number' AND jsonb_typeof(facts->'round') = 'number' AND
    jsonb_typeof(facts->'cancelRequested') = 'boolean' AND jsonb_typeof(facts->'wireRequestIds') = 'array'
  ),
  CONSTRAINT mcp_intent_identity CHECK ((facts->>'id'=id AND facts->>'identity'=identity AND facts->>'requestDigest'=request_digest) IS TRUE),
  CONSTRAINT mcp_intent_state CHECK (facts->>'state' IN ('intended','sent','input-required','succeeded','tool-error','refused','unknown')),
  CONSTRAINT mcp_intent_attempts CHECK ((facts->>'sendAttempts')::integer >= 0 AND (facts->>'round')::integer >= 0 AND (facts->>'generation')::integer >= 1)
);
