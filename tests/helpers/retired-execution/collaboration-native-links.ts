/** Exact durable relationships, including retired attempt/branch references. */
export const nativeRuns = `scoped_runs AS (
  SELECT r.* FROM collaboration_runs r
  WHERE r.collaboration_id=$1 AND r.tenant_id=$2 AND ($3::text IS NULL OR r.id=$3)
), links AS (
  SELECT id AS outer_id, inner_run_id AS native_id FROM scoped_runs
  UNION SELECT id, continuation_run_id FROM scoped_runs
  UNION SELECT r.id, branch->>'innerRunId' FROM scoped_runs r,
    LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.branches)='array' THEN r.branches ELSE '[]'::jsonb END) branch
  UNION SELECT r.id, e.payload->>'innerRunId' FROM scoped_runs r
    JOIN collaboration_events e ON e.collaboration_id=r.collaboration_id
      AND e.payload->>'runId'=r.id AND e.type IN ('run.queued','run.branch_queued')
  UNION SELECT r.id, branch->>'innerRunId' FROM scoped_runs r
    JOIN collaboration_events e ON e.collaboration_id=r.collaboration_id
      AND e.payload->>'runId'=r.id AND e.type='run.queued',
    LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(e.payload->'branches')='array' THEN e.payload->'branches' ELSE '[]'::jsonb END) branch
  UNION SELECT r.id, n.id FROM scoped_runs r JOIN agent_runs n
    ON n.tenant_id=r.tenant_id AND n.workspace_id=r.workspace_id
      AND n.input->'context'->>'kind'='collaboration' AND n.input->'context'->>'id'=r.id
), native_runs AS (
  SELECT DISTINCT r.id AS outer_id,n.id AS native_id FROM links l
  JOIN scoped_runs r ON r.id=l.outer_id
  JOIN agent_runs n ON n.id=l.native_id AND n.tenant_id=r.tenant_id
    AND n.workspace_id=r.workspace_id
  WHERE (n.input->'context'->>'id' IS NULL OR n.input->'context'->>'id'=r.id)
    AND (((r.principal IS NULL OR r.principal='null'::jsonb) AND COALESCE(n.input->'principal','null'::jsonb)='null'::jsonb)
      OR (n.input->'principal'->'subject'->>'kind'=r.principal->>'subjectKind'
        AND n.input->'principal'->'subject'->>'id'=r.principal->>'subjectId'))
)`;
