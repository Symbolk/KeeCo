/**
 * P16 batches 6/7: PostgreSQL Matter repository, ported from the legacy Go
 * `orchestration/repository/postgres/matter*.go`.
 *
 * Schema-mapping deviations from the legacy SQL (the new collaboration and
 * identity schemas differ; see docs/verification/P16.md):
 * - `users` → `identity_users`, the legacy `AND NOT deleted` filter dropped
 *   (the new table has no tombstone column; `status='active'` kept where the
 *   legacy SQL checked it).
 * - `collaboration_collaborators` → `collaboration_participants`,
 *   `scope='collaboration'` → `participant_scope='collaboration'`; the new
 *   participant table carries no tenant column because `collaborations.id` is
 *   globally unique.
 * - `collaboration_runs.state` → `status`; the legacy per-run creator columns
 *   do not exist yet, so the capture source-run check verifies the run belongs
 *   to the same tenant+collaboration (membership is locked separately).
 * - `collaborations` has no status/execution_mode/trigger_kind/version columns;
 *   the entry query maps to `kind IN ('personal','group') AND
 *   purpose='general'`, and collaboration event fan-out inserts into
 *   `collaboration_events` with MAX(seq)+1 under the collaboration row lock.
 * - The completion goal gate keeps the binding-state clause but drops the
 *   Goal-checkpoint freshness comparison (the runtime goal authority lands
 *   with a later P02-lineage batch, which must restore it; goal-binding writes
 *   are unavailable until then, so the gate is currently vacuous).
 * Error mapping preserves legacy postgres.MapError: missing row →
 * resource_not_found, 23505 → resource_conflict, 23514 →
 * constraint_violation, 40001/57014 → retryable unavailable.
 */
import type { Pool, PoolClient, QueryResultRow } from 'pg';

import type {
  MatterCaptureStore,
  MatterCollaborationEntryStore,
  MatterEntryTransaction,
  MatterEvidenceStore,
  MatterFactStore,
  MatterRelationReader,
  MatterStore,
  MatterWorkspaceFieldStore,
  MatterWorkspaceStore
} from './store.js';
import {
  MATTER_IMPACT_MAX_DEPTH,
  propagateMatterImpact,
  validateMatterFact,
  type MatterEvidenceObservation,
  type MatterFact,
  type MatterFactApplication,
  type MatterImpact,
  type MatterRelation
} from './facts.js';
import {
  MatterError,
  matterConflict,
  matterInvalid,
  matterUnavailable,
  defaultMatterWorkspaceFields,
  validateCollaborationMatterBinding,
  validateMatter,
  type CapturedMatter,
  type CaptureMatterSource,
  type CollaborationMatterBinding,
  type Matter,
  type MatterActor,
  type MatterAggregates,
  type MatterContextRecord,
  type MatterEvent,
  type MatterMemberBrief,
  type MatterMemberRecord,
  type MatterMemorySnapshot,
  type MatterMemoryView,
  type MatterPriority,
  type MatterQueryFilter,
  type MatterStage,
  type MatterStats,
  type MatterSummary,
  type MatterWorkspaceFields,
  type MatterWorkspaceSnapshot
} from './types.js';

type Querier = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

/** Legacy service event types mirrored onto linked collaborations. */
export const COLLABORATION_MATTER_BOUND_EVENT = 'collaboration.matter.bound';
export const COLLABORATION_MATTER_UNBOUND_EVENT = 'collaboration.matter.unbound';
export const COLLABORATION_MATTERS_CHANGED_EVENT = 'collaboration.matters.changed';

function notFound(): MatterError {
  return new MatterError('resource_not_found', 'Resource not found.');
}

/** Legacy infra postgres.MapError subset. */
function mapMatterError(error: unknown): never {
  if (error instanceof MatterError) throw error;
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case '23505':
      throw new MatterError('resource_conflict', 'Resource already exists.');
    case '23503':
      throw new MatterError(
        'reference_conflict',
        'Related resource conflicts with this operation.'
      );
    case '23514':
      throw new MatterError('constraint_violation', 'Resource violates a data constraint.');
    case '40001':
      throw new MatterError(
        'transaction_retry_required',
        'The operation could not be completed. Please retry.'
      );
    case '57014':
      throw new MatterError('query_canceled', 'The operation was canceled or timed out.');
    default:
      throw new MatterError('database_error', 'A database operation failed.');
  }
}

// ---------------------------------------------------------------------------
// SQL (legacy constants, schema-mapped)
// ---------------------------------------------------------------------------

const MATTER_COLUMNS = `matter.id,matter.tenant_id,matter.kind,matter.title,
  matter.description,matter.fact_revision,
  matter.accountable_owner_type,matter.accountable_owner_id,
  matter.business_object_refs,matter.policy_refs,
  matter.closure_policy_ref,matter.state,
  matter.created_at,matter.updated_at,matter.row_version`;

const INSERT_MATTER_SQL = `INSERT INTO matters(
  id,tenant_id,kind,title,description,fact_revision,
  accountable_owner_type,accountable_owner_id,business_object_refs,policy_refs,
  closure_policy_ref,state,next_event_sequence,row_version,created_at,updated_at
) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,2,$13,$14,$15)`;

const INSERT_MATTER_OWNER_SQL = `INSERT INTO matter_members(
  tenant_id,matter_id,principal_type,principal_id,role,status,
  added_by_type,added_by_id,joined_at,left_at,row_version
) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`;

const SELECT_ACCESSIBLE_MATTERS_SQL = `SELECT ${MATTER_COLUMNS}
FROM matters matter
JOIN matter_members member
  ON member.tenant_id=matter.tenant_id AND member.matter_id=matter.id
WHERE matter.tenant_id=$1
  AND member.principal_type='human' AND member.principal_id=$2
  AND member.status='active'
ORDER BY matter.updated_at DESC,matter.id DESC
LIMIT $3`;

const SELECT_ACCESSIBLE_MATTER_SQL = `SELECT ${MATTER_COLUMNS}
FROM matters matter
JOIN matter_members member
  ON member.tenant_id=matter.tenant_id AND member.matter_id=matter.id
WHERE matter.tenant_id=$1 AND matter.id=$3
  AND member.principal_type='human' AND member.principal_id=$2
  AND member.status='active'`;

const SELECT_OWNED_MATTER_SQL = `SELECT
  id,tenant_id,kind,title,description,fact_revision,
  accountable_owner_type,accountable_owner_id,business_object_refs,policy_refs,
  closure_policy_ref,state,created_at,updated_at,row_version
FROM matters
WHERE tenant_id=$1 AND id=$3
  AND accountable_owner_type='human' AND accountable_owner_id=$2`;

const UPDATE_OWNED_MATTER_SQL = `UPDATE matters
SET kind=$4,title=$5,description=$6,fact_revision=$7,
    business_object_refs=$8::jsonb,policy_refs=$9::jsonb,closure_policy_ref=$10,state=$11,
    row_version=$12,updated_at=$13
WHERE tenant_id=$1 AND accountable_owner_id=$2 AND id=$3 AND row_version=$14
RETURNING id,tenant_id,kind,title,description,fact_revision,
  accountable_owner_type,accountable_owner_id,business_object_refs,policy_refs,
  closure_policy_ref,state,created_at,updated_at,row_version`;

const ALLOCATE_MATTER_SEQUENCE_SQL = `UPDATE matters
SET next_event_sequence=next_event_sequence+1,row_version=row_version+$3,
    updated_at=GREATEST(updated_at,$4)
WHERE tenant_id=$1 AND id=$2
RETURNING next_event_sequence-1 AS next_event_sequence`;

const INSERT_MATTER_EVENT_SQL = `INSERT INTO matter_events(
  event_id,tenant_id,matter_id,sequence,event_type,actor_type,actor_id,payload,created_at
) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`;

const LIST_MATTER_MEMBERS_SQL = `SELECT
  member.matter_id,member.principal_type,member.principal_id,member.role,member.status,
  member.added_by_type,member.added_by_id,member.joined_at,member.left_at,member.row_version
FROM matter_members member
WHERE member.tenant_id=$1 AND member.matter_id=$3
  AND EXISTS(
    SELECT 1 FROM matter_members requester
    WHERE requester.tenant_id=member.tenant_id AND requester.matter_id=member.matter_id
      AND requester.principal_type='human' AND requester.principal_id=$2
      AND requester.status='active'
  )
ORDER BY CASE member.status WHEN 'active' THEN 0 ELSE 1 END,
  CASE member.role WHEN 'owner' THEN 0 ELSE 1 END,member.joined_at,member.principal_id
LIMIT 100`;

const LOCK_OWNED_MATTER_SQL = `SELECT 1 FROM matters
WHERE tenant_id=$1 AND id=$3
  AND accountable_owner_type='human' AND accountable_owner_id=$2
FOR UPDATE`;

const ADD_MATTER_MEMBER_SQL = `INSERT INTO matter_members(
  tenant_id,matter_id,principal_type,principal_id,role,status,
  added_by_type,added_by_id,joined_at,left_at,row_version
) SELECT $1,$2,$3,account.id,$5,'active',$6,$7,$8,NULL,1
FROM identity_users account
WHERE account.tenant_id=$1 AND account.id=$4 AND account.status='active'
ON CONFLICT(tenant_id,matter_id,principal_type,principal_id) DO UPDATE
SET role=EXCLUDED.role,status='active',added_by_type=EXCLUDED.added_by_type,
    added_by_id=EXCLUDED.added_by_id,joined_at=EXCLUDED.joined_at,left_at=NULL,
    row_version=matter_members.row_version+1
WHERE matter_members.status='removed'
RETURNING matter_id,principal_type,principal_id,role,status,
  added_by_type,added_by_id,joined_at,left_at,row_version`;

const REMOVE_MATTER_MEMBER_SQL = `UPDATE matter_members member
SET status='removed',left_at=$5,row_version=row_version+1
WHERE member.tenant_id=$1 AND member.matter_id=$3
  AND member.principal_type='human' AND member.principal_id=$4
  AND member.role<>'owner' AND member.status='active'
  AND EXISTS (SELECT 1 FROM matters matter WHERE matter.tenant_id=$1
    AND matter.id=$3 AND matter.accountable_owner_type='human' AND matter.accountable_owner_id=$2)
RETURNING member.matter_id,member.principal_type,member.principal_id,
  member.role,member.status,member.added_by_type,member.added_by_id,
  member.joined_at,member.left_at,member.row_version`;

const BIND_COLLABORATION_MATTER_AUTHORITY_SQL = `SELECT 1
FROM matters matter
JOIN matter_members matter_member
  ON matter_member.tenant_id=matter.tenant_id
 AND matter_member.matter_id=matter.id
JOIN collaborations collaboration
  ON collaboration.tenant_id=matter.tenant_id AND collaboration.id=$4
JOIN collaboration_participants collaboration_member
  ON collaboration_member.collaboration_id=collaboration.id
WHERE matter.tenant_id=$1 AND matter.id=$3
  AND matter.accountable_owner_type='human'
  AND matter.accountable_owner_id=$2
  AND matter_member.principal_type='human' AND matter_member.principal_id=$2
  AND matter_member.role='owner' AND matter_member.status='active'
  AND collaboration_member.principal_type='human'
  AND collaboration_member.principal_id=$2
  AND collaboration_member.participant_scope='collaboration'
  AND collaboration_member.status='active'
FOR UPDATE OF matter`;

const INSERT_COLLABORATION_MATTER_BINDING_SQL = `INSERT INTO collaboration_matter_bindings(
  id,tenant_id,collaboration_id,matter_id,state,
  created_by_type,created_by_id,created_at,row_version
) VALUES($1,$2,$3,$4,'active',$5,$6,$7,1)`;

const REMOVE_COLLABORATION_MATTER_BINDING_SQL = `UPDATE collaboration_matter_bindings
SET state='removed',removed_by_type='human',removed_by_id=$2,removed_at=$5,
    row_version=row_version+1
WHERE tenant_id=$1 AND collaboration_id=$3 AND matter_id=$4 AND state='active'
RETURNING id,tenant_id,collaboration_id,matter_id,created_by_type,created_by_id,created_at`;

const ACTIVE_GOAL_BINDINGS_COUNT_SQL = `(
    SELECT COUNT(*)
    FROM matter_goal_bindings goal_binding
    JOIN matter_goal_binding_revisions goal_revision
      ON goal_revision.tenant_id=goal_binding.tenant_id
     AND goal_revision.id=goal_binding.current_revision_id
    WHERE goal_binding.tenant_id=matter.tenant_id
      AND goal_binding.matter_id=matter.id
      AND goal_revision.state='active'
      AND goal_revision.effective_from <= CURRENT_TIMESTAMP
      AND (goal_revision.effective_until IS NULL
        OR goal_revision.effective_until > CURRENT_TIMESTAMP)
  )`;

const COLLABORATION_MATTER_CONTEXT_SQL = `SELECT
  ${MATTER_COLUMNS},
  matter.priority,matter.external,matter.tags,matter.due_at,matter.stages,matter.stage_key,
  COALESCE((SELECT count(*) FROM matter_message_assignments assignment
    WHERE assignment.tenant_id=matter.tenant_id AND assignment.matter_id=matter.id
      AND assignment.superseded_at IS NULL),0) AS discussion_count,
  COALESCE((SELECT count(*) FROM matter_facts fact
    WHERE fact.tenant_id=matter.tenant_id AND fact.matter_id=matter.id
      AND fact.kind='todo'
      AND fact.validity IN ('effective','pending_verification','candidate')),0) AS todo_count,
  COALESCE((SELECT count(*) FROM matter_facts fact
    WHERE fact.tenant_id=matter.tenant_id AND fact.matter_id=matter.id
      AND fact.validity IN ('candidate','pending_verification')),0) AS pending_count,
  progress.event_type AS progress_type,COALESCE(NULLIF(progress_actor.display_name,''),'') AS progress_actor_name,
  progress.payload AS progress_payload,progress.created_at AS progress_at,
  member_briefs.member_count AS member_count,member_briefs.members AS member_briefs,
  COALESCE(NULLIF(owner_user.display_name,''),'') AS owner_display,
  binding.id AS binding_id,binding.tenant_id AS binding_tenant_id,
  binding.collaboration_id AS binding_collaboration_id,binding.matter_id AS binding_matter_id,
  binding.created_by_type AS binding_created_by_type,
  binding.created_by_id AS binding_created_by_id,
  binding.created_at AS binding_created_at,
  ${ACTIVE_GOAL_BINDINGS_COUNT_SQL} AS active_goal_bindings
FROM collaborations collaboration
JOIN collaboration_participants collaboration_member
  ON collaboration_member.collaboration_id=collaboration.id
JOIN collaboration_matter_bindings binding
  ON binding.tenant_id=collaboration.tenant_id
 AND binding.collaboration_id=collaboration.id AND binding.state='active'
JOIN matters matter
  ON matter.tenant_id=binding.tenant_id AND matter.id=binding.matter_id
JOIN matter_members matter_member
  ON matter_member.tenant_id=matter.tenant_id AND matter_member.matter_id=matter.id
LEFT JOIN identity_users owner_user
  ON owner_user.tenant_id=matter.tenant_id AND owner_user.id=matter.accountable_owner_id
LEFT JOIN LATERAL (
  SELECT event.event_type,event.actor_id,event.payload,event.created_at
  FROM matter_events event
  WHERE event.tenant_id=matter.tenant_id AND event.matter_id=matter.id
  ORDER BY event.sequence DESC
  LIMIT 1
) progress ON true
LEFT JOIN identity_users progress_actor
  ON progress_actor.tenant_id=matter.tenant_id AND progress_actor.id=progress.actor_id
LEFT JOIN LATERAL (
  SELECT count(*) AS member_count,
    COALESCE(jsonb_agg(jsonb_build_object(
      'id',brief_member.principal_id,
      'name',COALESCE(NULLIF(brief_user.display_name,''),'成员'),
      'role',brief_member.role) ORDER BY brief_member.joined_at,brief_member.principal_id),'[]'::jsonb) AS members
  FROM matter_members brief_member
  LEFT JOIN identity_users brief_user
    ON brief_user.tenant_id=brief_member.tenant_id AND brief_user.id=brief_member.principal_id
  WHERE brief_member.tenant_id=matter.tenant_id AND brief_member.matter_id=matter.id
    AND brief_member.principal_type='human' AND brief_member.status='active'
) member_briefs ON true
WHERE collaboration.tenant_id=$1 AND collaboration.id=$3
  AND collaboration_member.principal_type='human'
  AND collaboration_member.principal_id=$2
  AND collaboration_member.participant_scope='collaboration'
  AND collaboration_member.status='active'
  AND matter_member.principal_type='human' AND matter_member.principal_id=$2
  AND matter_member.status='active'
ORDER BY binding.created_at,binding.id`;

const READ_MATTER_MEMORY_SQL = `SELECT matter.id,
  COALESCE(memory.content,'') AS content,
  COALESCE(memory.revision,0) AS revision,
  COALESCE(memory.updated_by_id,'') AS updated_by_id,
  COALESCE(memory.updated_at,matter.created_at) AS updated_at,
  member.role IN ('owner','contributor') AND matter.state NOT IN ('completed','cancelled') AS can_edit
FROM matters matter
JOIN matter_members member ON member.tenant_id=matter.tenant_id AND member.matter_id=matter.id
LEFT JOIN matter_memories memory ON memory.tenant_id=matter.tenant_id AND memory.matter_id=matter.id
WHERE matter.tenant_id=$1 AND matter.id=$3
  AND member.principal_type='human' AND member.principal_id=$2 AND member.status='active'`;

const LOCK_MATTER_MEMORY_SQL = `${READ_MATTER_MEMORY_SQL} FOR UPDATE OF matter,member`;

const SAVE_MATTER_MEMORY_SQL = `INSERT INTO matter_memories(
  tenant_id,matter_id,content,revision,updated_by_id,updated_at
) VALUES($1,$2,$3,$4,$5,$6)
ON CONFLICT(tenant_id,matter_id) DO UPDATE
SET content=EXCLUDED.content,revision=EXCLUDED.revision,
    updated_by_id=EXCLUDED.updated_by_id,updated_at=EXCLUDED.updated_at
WHERE matter_memories.revision=$7
RETURNING matter_id`;

const TOUCH_MATTER_MEMORY_SQL = `UPDATE matters SET row_version=row_version+1,updated_at=$3
WHERE tenant_id=$1 AND id=$2`;

const COMPLETE_MATTER_SQL = `UPDATE matters matter
SET state='completed',row_version=row_version+1,updated_at=$5
WHERE matter.tenant_id=$1 AND matter.id=$3 AND matter.accountable_owner_id=$2
  AND matter.row_version=$4 AND matter.state IN ('active','blocked')
  AND matter.closure_policy_ref='closure:manual-review'
  AND NOT EXISTS (
    SELECT 1 FROM matter_run_contexts context
    JOIN collaboration_runs run ON run.tenant_id=context.tenant_id AND run.id=context.collaboration_run_id
    WHERE context.tenant_id=matter.tenant_id AND context.matter_id=matter.id
      AND run.status NOT IN ('succeeded','partial','failed','cancelled')
  )
  AND NOT EXISTS (
    SELECT 1 FROM matter_goal_bindings binding
    JOIN matter_goal_binding_revisions revision
      ON revision.tenant_id=binding.tenant_id AND revision.id=binding.current_revision_id
    WHERE binding.tenant_id=matter.tenant_id AND binding.matter_id=matter.id
      AND revision.role IN ('primary','required')
      AND revision.state NOT IN ('fulfilled','waived','cancelled','superseded')
  )
RETURNING matter.id,matter.tenant_id,matter.kind,matter.title,matter.description,matter.fact_revision,
  matter.accountable_owner_type,matter.accountable_owner_id,matter.business_object_refs,matter.policy_refs,
  matter.closure_policy_ref,matter.state,matter.created_at,matter.updated_at,matter.row_version`;

const MATTER_EVENTS_SQL = `SELECT event.event_id,event.matter_id,event.event_type,event.sequence,
  event.actor_type,event.actor_id,
  CASE WHEN event.event_type='matter.evidence_received' THEN
    jsonb_set(event.payload,'{applications}',COALESCE((
      SELECT jsonb_agg(application.value ORDER BY application.ordinality)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(event.payload->'applications')='array'
        THEN event.payload->'applications' ELSE '[]'::jsonb END) WITH ORDINALITY application
      WHERE EXISTS (SELECT 1 FROM matter_members target
        WHERE target.tenant_id=event.tenant_id AND target.matter_id=application.value->>'matterId'
          AND target.principal_type='human' AND target.principal_id=$2 AND target.status='active')
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(application.value->'reasons') reason
        WHERE NOT EXISTS (SELECT 1 FROM matter_members origin
          WHERE origin.tenant_id=event.tenant_id AND origin.matter_id=reason->>'fromMatter'
            AND origin.principal_type='human' AND origin.principal_id=$2 AND origin.status='active')
        OR NOT EXISTS (SELECT 1 FROM matter_members destination
          WHERE destination.tenant_id=event.tenant_id AND destination.matter_id=reason->>'toMatter'
            AND destination.principal_type='human' AND destination.principal_id=$2 AND destination.status='active')
      )
    ),'[]'::jsonb),false)
  WHEN event.event_type='fact_recorded' AND event.payload ? 'sourceMatterId'
    AND NOT EXISTS (SELECT 1 FROM matter_members source
      WHERE source.tenant_id=event.tenant_id AND source.matter_id=event.payload->>'sourceMatterId'
        AND source.principal_type='human' AND source.principal_id=$2 AND source.status='active')
    THEN event.payload-'sourceMatterId'
  ELSE event.payload END AS payload,event.created_at
FROM matter_events event
WHERE event.tenant_id=$1 AND event.matter_id=$3 AND event.sequence>$4
  AND EXISTS (SELECT 1 FROM matter_members member
    WHERE member.tenant_id=event.tenant_id AND member.matter_id=event.matter_id
      AND member.principal_type='human' AND member.principal_id=$2 AND member.status='active')
ORDER BY event.sequence LIMIT $5`;

const READ_MATTER_WORKSPACE_SQL = `SELECT
  matter.priority,matter.external,matter.tags,matter.due_at,matter.stages,matter.stage_key,
  matter.row_version,matter.state
FROM matters matter
WHERE matter.tenant_id=$1 AND matter.id=$3
  AND matter.accountable_owner_type='human' AND matter.accountable_owner_id=$2`;

const UPDATE_MATTER_WORKSPACE_SQL = `UPDATE matters
SET priority=$4,external=$5,tags=$6::jsonb,due_at=$7,stages=$8::jsonb,stage_key=$9,
    row_version=row_version+1,updated_at=$10
WHERE tenant_id=$1 AND id=$3
  AND accountable_owner_type='human' AND accountable_owner_id=$2
  AND row_version=$11 AND state NOT IN ('completed','cancelled')
RETURNING priority,external,tags,due_at,stages,stage_key,row_version`;

const MATTER_STATS_SQL = `SELECT
  COALESCE(count(*) FILTER (WHERE matter.state IN ('active','blocked')
    AND matter.accountable_owner_id=$2
    AND (EXISTS (
      SELECT 1 FROM matter_facts fact
      WHERE fact.tenant_id=matter.tenant_id AND fact.matter_id=matter.id
        AND fact.validity IN ('candidate','pending_verification'))
      OR (matter.due_at IS NOT NULL AND matter.due_at < CURRENT_TIMESTAMP))),0) AS needs_action,
  COALESCE(count(*) FILTER (WHERE matter.state='active'),0) AS in_progress,
  COALESCE(count(*) FILTER (WHERE matter.state='blocked'),0) AS waiting,
  COALESCE(count(*) FILTER (WHERE matter.state='completed'
    AND matter.updated_at >= CURRENT_TIMESTAMP - interval '30 days'),0) AS completed_recent
FROM matters matter
JOIN matter_members member
  ON member.tenant_id=matter.tenant_id AND member.matter_id=matter.id
WHERE matter.tenant_id=$1
  AND member.principal_type='human' AND member.principal_id=$2
  AND member.status='active'`;

const ACCESSIBLE_MATTER_SUMMARY_SQL = `SELECT
  ${MATTER_COLUMNS},
  COALESCE(NULLIF(owner.display_name,''),'成员信息不可用') AS owner_display,
  matter.priority,matter.external,matter.tags,matter.due_at,matter.stages,matter.stage_key,
  COALESCE((SELECT count(*) FROM matter_message_assignments assignment
    WHERE assignment.tenant_id=matter.tenant_id AND assignment.matter_id=matter.id
      AND assignment.superseded_at IS NULL),0) AS discussion_count,
  COALESCE((SELECT count(*) FROM matter_facts fact
    WHERE fact.tenant_id=matter.tenant_id AND fact.matter_id=matter.id
      AND fact.kind='todo'
      AND fact.validity IN ('effective','pending_verification','candidate')),0) AS todo_count,
  COALESCE((SELECT count(*) FROM matter_facts fact
    WHERE fact.tenant_id=matter.tenant_id AND fact.matter_id=matter.id
      AND fact.validity IN ('candidate','pending_verification')),0) AS pending_count,
  progress.event_type AS progress_type,COALESCE(NULLIF(progress_actor.display_name,''),'') AS progress_actor_name,
  progress.payload AS progress_payload,progress.created_at AS progress_at,
  member_briefs.member_count AS member_count,member_briefs.members AS member_briefs
FROM matters matter
JOIN matter_members member
  ON member.tenant_id=matter.tenant_id AND member.matter_id=matter.id
LEFT JOIN identity_users owner
  ON owner.tenant_id=matter.tenant_id AND owner.id=matter.accountable_owner_id
LEFT JOIN LATERAL (
  SELECT event.event_type,event.actor_id,event.payload,event.created_at
  FROM matter_events event
  WHERE event.tenant_id=matter.tenant_id AND event.matter_id=matter.id
  ORDER BY event.sequence DESC
  LIMIT 1
) progress ON true
LEFT JOIN identity_users progress_actor
  ON progress_actor.tenant_id=matter.tenant_id AND progress_actor.id=progress.actor_id
LEFT JOIN LATERAL (
  SELECT count(*) AS member_count,
    COALESCE(jsonb_agg(jsonb_build_object(
      'id',brief_member.principal_id,
      'name',COALESCE(NULLIF(brief_user.display_name,''),'成员'),
      'role',brief_member.role) ORDER BY brief_member.joined_at,brief_member.principal_id),'[]'::jsonb) AS members
  FROM matter_members brief_member
  LEFT JOIN identity_users brief_user
    ON brief_user.tenant_id=brief_member.tenant_id AND brief_user.id=brief_member.principal_id
  WHERE brief_member.tenant_id=matter.tenant_id AND brief_member.matter_id=matter.id
    AND brief_member.principal_type='human' AND brief_member.status='active'
) member_briefs ON true
WHERE matter.tenant_id=$1
  AND member.principal_type='human' AND member.principal_id=$2
  AND member.status='active'`;

const QUERY_ACCESSIBLE_MATTERS_SQL = `${ACCESSIBLE_MATTER_SUMMARY_SQL}
  AND ($3='all' OR ($3='owned' AND matter.accountable_owner_id=$2)
    OR ($3='participating' AND matter.accountable_owner_id<>$2))
  AND ($4='' OR matter.state=$4)
  AND ($5='' OR strpos(lower(matter.title||E'\n'||matter.description),lower($5))>0)
  AND ($6::timestamptz IS NULL OR (matter.updated_at,matter.id)<($6::timestamptz,$7))
ORDER BY matter.updated_at DESC,matter.id DESC
LIMIT $8`;

const GET_ACCESSIBLE_MATTER_SUMMARY_SQL = `${ACCESSIBLE_MATTER_SUMMARY_SQL} AND matter.id=$3`;

const CAPTURE_MEMBERSHIP_SQL = `SELECT 1 FROM collaboration_participants participant
JOIN collaborations collaboration ON collaboration.id=participant.collaboration_id
WHERE collaboration.tenant_id=$1 AND participant.collaboration_id=$2 AND participant.principal_type='human'
  AND participant.principal_id=$3 AND participant.participant_scope='collaboration' AND participant.status='active'
FOR SHARE OF participant`;

const CAPTURE_SOURCE_RUN_SQL = `SELECT 1 FROM collaboration_runs
WHERE tenant_id=$1 AND id=$2 AND collaboration_id=$3`;

const INSERT_CAPTURE_REQUEST_SQL = `INSERT INTO matter_capture_requests(tenant_id,user_id,request_key,request_digest)
VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,user_id,request_key) DO NOTHING`;

const LOCK_CAPTURE_REQUEST_SQL = `SELECT request_digest,result FROM matter_capture_requests
WHERE tenant_id=$1 AND user_id=$2 AND request_key=$3 FOR UPDATE`;

const SAVE_CAPTURE_RESULT_SQL = `UPDATE matter_capture_requests SET result=$4::jsonb
WHERE tenant_id=$1 AND user_id=$2 AND request_key=$3`;

const ENTRY_ADVISORY_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended(json_build_array('matter-collaboration-entry',$1::text,$2::text)::text,0))`;

const SELECT_MATTER_ENTRY_COLLABORATION_SQL = `SELECT collaboration.id
FROM collaborations collaboration
JOIN collaboration_matter_bindings binding
  ON binding.tenant_id=collaboration.tenant_id AND binding.collaboration_id=collaboration.id
JOIN collaboration_participants member
  ON member.collaboration_id=collaboration.id
WHERE collaboration.tenant_id=$1 AND binding.matter_id=$3 AND binding.state='active'
  AND collaboration.kind IN ('personal','group') AND collaboration.purpose='general'
  AND member.principal_type='human' AND member.principal_id=$2 AND member.status='active'
  AND member.participant_scope='collaboration'
  AND member.role IN ('owner','coordinator','contributor','reviewer','observer')
  AND EXISTS (SELECT 1 FROM matter_members access
    WHERE access.tenant_id=$1 AND access.matter_id=$3
      AND access.principal_type='human' AND access.principal_id=$2 AND access.status='active')
  AND NOT EXISTS (
    SELECT 1 FROM collaboration_runs run
    WHERE run.tenant_id=collaboration.tenant_id AND run.collaboration_id=collaboration.id
      AND run.status NOT IN ('succeeded','partial','failed','cancelled')
      AND NOT EXISTS (SELECT 1 FROM matter_run_contexts context
        WHERE context.tenant_id=run.tenant_id AND context.collaboration_run_id=run.id
          AND context.collaboration_id=run.collaboration_id AND context.matter_id=$3)
  )
ORDER BY EXISTS (
  SELECT 1 FROM collaboration_runs run
  WHERE run.tenant_id=collaboration.tenant_id AND run.collaboration_id=collaboration.id
    AND run.status NOT IN ('succeeded','partial','failed','cancelled')
) DESC, collaboration.updated_at DESC, collaboration.id DESC
LIMIT 1`;

const LOCK_LINKED_COLLABORATIONS_SQL = `SELECT c.id FROM collaborations c
WHERE c.tenant_id=$1 AND EXISTS (SELECT 1 FROM collaboration_matter_bindings b
  WHERE b.tenant_id=c.tenant_id AND b.collaboration_id=c.id AND b.matter_id=$2 AND b.state='active')
ORDER BY c.id FOR UPDATE OF c NOWAIT`;

const INSERT_ENTRY_COLLABORATION_SQL = `INSERT INTO collaborations
  (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`;

const INSERT_ENTRY_OWNER_SQL = `INSERT INTO collaboration_participants
  (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, reason, created_at, updated_at)
VALUES ($1, $2, 'human', $3, 'owner', 'collaboration', 'active', $3, NULL, $4, $4)`;

const TOUCH_LINKED_COLLABORATIONS_SQL = `UPDATE collaborations c SET updated_at=$3
WHERE c.tenant_id=$1 AND EXISTS (
  SELECT 1 FROM collaboration_matter_bindings b
  WHERE b.tenant_id=c.tenant_id AND b.collaboration_id=c.id
    AND b.matter_id=$2 AND b.state='active'
) RETURNING c.id`;

const INSERT_COLLABORATION_EVENT_SQL = `INSERT INTO collaboration_events(collaboration_id, seq, type, payload, occurred_at)
VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM collaboration_events WHERE collaboration_id = $1), $2, $3::jsonb, $4)`;

const TOUCH_COLLABORATION_SQL = `UPDATE collaborations SET updated_at=$3
WHERE tenant_id=$1 AND id=$2`;

// -- facts + evidence (legacy matter_state.go / matter_evidence_observation.go
// / matter_relation.go read side / matter_event_wait.go lockMatterEventScope) --

const LOAD_MATTER_FACTS_SQL = `SELECT f.fact_id,f.matter_id,f.kind,f.fact_key,f.value,f.summary,
  f.source_ref,f.occurred_at,f.recorded_at,f.revision,f.validity,
  f.supersedes,f.recorded_by_type,f.recorded_by_id
FROM matter_facts f
JOIN matter_members member
  ON member.tenant_id=f.tenant_id AND member.matter_id=f.matter_id
    AND member.principal_type='human' AND member.principal_id=$2
    AND member.status='active'
WHERE f.tenant_id=$1 AND f.matter_id=$3
ORDER BY f.recorded_at,f.fact_id`;

// The lock serializes concurrent fact writers on the matter row itself;
// fact_revision doubles as the optimistic fence for the folded write.
const LOCK_MATTER_FOR_FACTS_SQL = `SELECT fact_revision FROM matters
WHERE tenant_id=$1 AND id=$2
FOR UPDATE`;

const UPSERT_MATTER_FACT_SQL = `INSERT INTO matter_facts(
  tenant_id,fact_id,matter_id,kind,fact_key,value,summary,
  source_ref,occurred_at,recorded_at,revision,validity,
  supersedes,recorded_by_type,recorded_by_id
) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15)
ON CONFLICT(tenant_id,matter_id,fact_key,revision) DO NOTHING`;

const UPDATE_MATTER_FACT_VALIDITY_SQL = `UPDATE matter_facts SET validity=$4
WHERE tenant_id=$1 AND matter_id=$2 AND fact_id=$3 AND validity=$5`;

const BUMP_MATTER_FACT_REVISION_SQL = `UPDATE matters
SET fact_revision=fact_revision+1,updated_at=$3,row_version=row_version+1
WHERE tenant_id=$1 AND id=$2 AND fact_revision=$4
RETURNING fact_revision`;

const INSERT_MATTER_FACT_EVENT_SQL = `INSERT INTO matter_events(
  event_id,tenant_id,matter_id,sequence,event_type,actor_type,actor_id,payload,created_at
) VALUES($1,$2,$3,$4,'fact_recorded',$5,$6,$7::jsonb,$8)`;

// Legacy allocateMatterFactSequenceSQL: unlike ALLOCATE_MATTER_SEQUENCE_SQL it
// does not touch row_version/updated_at.
const ALLOCATE_MATTER_FACT_SEQUENCE_SQL = `UPDATE matters
SET next_event_sequence=next_event_sequence+1
WHERE tenant_id=$1 AND id=$2
RETURNING next_event_sequence-1 AS next_event_sequence`;

const LOCK_MATTER_EVENT_SCOPE_SQL = `SELECT matter.id FROM matters matter
JOIN matter_members member ON member.tenant_id=matter.tenant_id
  AND member.matter_id=matter.id
WHERE matter.tenant_id=$1 AND matter.id=$2
  AND member.principal_type='human' AND member.principal_id=$3
  AND member.status='active'
FOR UPDATE OF matter,member`;

const SELECT_MATTER_EVIDENCE_RECEIPT_SQL = `SELECT payload->>'requestDigest' AS request_digest
FROM matter_events
WHERE tenant_id=$1 AND matter_id=$2 AND event_id=$3 AND event_type='matter.evidence_received'`;

// Legacy selectMatterRelationsByNodeSQL: the edge set around one matter that
// the actor can see on both endpoints. Hidden nodes cannot bridge visible
// nodes; traversal stays within the domain's propagation depth.
const SELECT_MATTER_RELATIONS_BY_NODE_SQL = `
WITH RECURSIVE visible_relations AS MATERIALIZED (
  SELECT rel.* FROM matter_relations rel
  JOIN matter_members origin
    ON origin.tenant_id=rel.tenant_id AND origin.matter_id=rel.from_matter
    AND origin.principal_type='human' AND origin.principal_id=$2 AND origin.status='active'
  JOIN matter_members target
    ON target.tenant_id=rel.tenant_id AND target.matter_id=rel.to_matter
    AND target.principal_type='human' AND target.principal_id=$2 AND target.status='active'
  WHERE rel.tenant_id=$1
), reachable(direction, matter_id, depth) AS (
  VALUES ('out'::text, $3::text, 0), ('in'::text, $3::text, 0)
  UNION
  SELECT r.direction,
    CASE WHEN r.direction='out' THEN rel.to_matter ELSE rel.from_matter END,
    r.depth+1
  FROM reachable r JOIN visible_relations rel
    ON ((r.direction='out' AND rel.from_matter=r.matter_id)
      OR (r.direction='in' AND rel.to_matter=r.matter_id))
  WHERE r.depth < $4
), edges AS (
  SELECT DISTINCT rel.relation_id, rel.tenant_id, rel.from_matter, rel.to_matter,
    rel.kind, rel.source_ref, rel.version, rel.created_by_type, rel.created_by_id,
    rel.created_at
  FROM visible_relations rel JOIN reachable r ON r.depth < $4 AND
    ((r.direction='out' AND rel.from_matter=r.matter_id)
     OR (r.direction='in' AND rel.to_matter=r.matter_id))
)
SELECT * FROM edges ORDER BY relation_id COLLATE "C"`;

// ---------------------------------------------------------------------------
// Row shapes
// ---------------------------------------------------------------------------

interface MatterRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  kind: string;
  title: string;
  description: string;
  fact_revision: string;
  accountable_owner_type: 'human';
  accountable_owner_id: string;
  business_object_refs: string[] | string;
  policy_refs: string[] | string;
  closure_policy_ref: string;
  state: Matter['state'];
  created_at: Date;
  updated_at: Date;
  row_version: string;
}

interface MemberRow extends QueryResultRow {
  matter_id: string;
  principal_type: 'human';
  principal_id: string;
  role: MatterMemberRecord['role'];
  status: string;
  added_by_type: 'human';
  added_by_id: string;
  joined_at: Date;
  left_at: Date | null;
  row_version: string;
}

interface BindingRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  collaboration_id: string;
  matter_id: string;
  created_by_type: 'human';
  created_by_id: string;
  created_at: Date;
}

interface WorkspaceRow extends QueryResultRow {
  priority: MatterPriority;
  external: boolean;
  tags: string[] | string;
  due_at: Date | null;
  stages: MatterStage[] | string;
  stage_key: string;
}

interface SummaryRow extends MatterRow, WorkspaceRow {
  owner_display: string;
  discussion_count: string;
  todo_count: string;
  pending_count: string;
  progress_type: string | null;
  progress_actor_name: string;
  progress_payload: Record<string, unknown> | string | null;
  progress_at: Date | null;
  member_count: string;
  member_briefs: { id: string; name: string; role: string }[] | string;
}

interface MemoryRow extends QueryResultRow {
  id: string;
  content: string;
  revision: string;
  updated_by_id: string;
  updated_at: Date;
  can_edit: boolean;
}

interface EventRow extends QueryResultRow {
  event_id: string;
  matter_id: string;
  event_type: string;
  sequence: string;
  actor_type: 'human';
  actor_id: string;
  payload: unknown;
  created_at: Date;
}

interface MatterFactRow extends QueryResultRow {
  fact_id: string;
  matter_id: string;
  kind: MatterFact['kind'];
  fact_key: string;
  value: unknown;
  summary: string;
  source_ref: string;
  occurred_at: Date;
  recorded_at: Date;
  revision: string;
  validity: MatterFact['validity'];
  supersedes: string;
  recorded_by_type: 'human';
  recorded_by_id: string;
}

interface MatterRelationRow extends QueryResultRow {
  relation_id: string;
  tenant_id: string;
  from_matter: string;
  to_matter: string;
  kind: MatterRelation['kind'];
  source_ref: string;
  version: string;
  created_by_type: 'human';
  created_by_id: string;
  created_at: Date;
}

// ---------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------

function jsonArray<T>(value: T[] | string): T[] {
  return typeof value === 'string' ? (JSON.parse(value) as T[]) : value;
}

function rowToFact(row: MatterFactRow, tenantId: string): MatterFact {
  // node-pg already parses jsonb; `undefined` mirrors the legacy empty
  // RawMessage, which the reducer never persists (evidence facts live only in
  // the audit event payload).
  return {
    id: row.fact_id,
    tenantId,
    matterId: row.matter_id,
    kind: row.kind,
    key: row.fact_key,
    value: row.value === null ? undefined : row.value,
    summary: row.summary,
    sourceRef: row.source_ref,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    revision: Number(row.revision),
    validity: row.validity,
    supersedes: row.supersedes,
    recordedBy: { type: row.recorded_by_type, id: row.recorded_by_id }
  };
}

function rowToRelation(row: MatterRelationRow): MatterRelation {
  return {
    id: row.relation_id,
    tenantId: row.tenant_id,
    fromMatter: row.from_matter,
    toMatter: row.to_matter,
    kind: row.kind,
    sourceRef: row.source_ref,
    version: Number(row.version),
    createdBy: { type: row.created_by_type, id: row.created_by_id },
    createdAt: row.created_at
  };
}

/**
 * Legacy sameMatterFactVersion: fact content and its source are immutable at
 * one version. Only validity is folded in place; the observation causing it is
 * retained in matter_events.
 */
function sameMatterFactVersion(left: MatterFact, right: MatterFact): boolean {
  return (
    left.id === right.id &&
    left.tenantId === right.tenantId &&
    left.matterId === right.matterId &&
    left.kind === right.kind &&
    left.key === right.key &&
    JSON.stringify(left.value ?? null) === JSON.stringify(right.value ?? null) &&
    left.summary === right.summary &&
    left.sourceRef === right.sourceRef &&
    left.occurredAt.getTime() === right.occurredAt.getTime() &&
    left.recordedAt.getTime() === right.recordedAt.getTime() &&
    left.revision === right.revision &&
    left.supersedes === right.supersedes &&
    left.recordedBy.type === right.recordedBy.type &&
    left.recordedBy.id === right.recordedBy.id
  );
}

/** Legacy sameMatterEvidenceImpacts. */
function sameMatterEvidenceImpacts(left: MatterImpact[], right: MatterImpact[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((impact, index) => {
    const other = right[index]!;
    return (
      impact.matterId === other.matterId &&
      impact.depth === other.depth &&
      impact.reasons.length === other.reasons.length &&
      impact.reasons.every((reason, reasonIndex) => {
        const otherReason = other.reasons[reasonIndex]!;
        return (
          reason.relationId === otherReason.relationId &&
          reason.kind === otherReason.kind &&
          reason.fromMatter === otherReason.fromMatter &&
          reason.toMatter === otherReason.toMatter &&
          reason.affectedKey === otherReason.affectedKey
        );
      })
    );
  });
}

function rowToMatter(row: QueryResultRow): Matter {
  const item: Matter = {
    id: row['id'] as string,
    tenantId: row['tenant_id'] as string,
    kind: row['kind'] as string,
    title: row['title'] as string,
    description: row['description'] as string,
    factRevision: Number(row['fact_revision']),
    accountableOwner: {
      type: row['accountable_owner_type'] as 'human',
      id: row['accountable_owner_id'] as string
    },
    businessObjectRefs: jsonArray<string>(row['business_object_refs'] as string[] | string),
    policyRefs: jsonArray<string>(row['policy_refs'] as string[] | string),
    closurePolicyRef: row['closure_policy_ref'] as string,
    state: row['state'] as Matter['state'],
    createdAt: row['created_at'] as Date,
    updatedAt: row['updated_at'] as Date,
    rowVersion: Number(row['row_version'])
  };
  if (!validateMatter(item)) throw matterUnavailable();
  return item;
}

function rowToMember(row: MemberRow): MatterMemberRecord {
  return {
    matterId: row.matter_id,
    principal: { type: row.principal_type, id: row.principal_id },
    role: row.role,
    status: row.status,
    addedBy: { type: row.added_by_type, id: row.added_by_id },
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    rowVersion: Number(row.row_version)
  };
}

function rowToBinding(row: BindingRow): CollaborationMatterBinding {
  const binding: CollaborationMatterBinding = {
    id: row.id,
    tenantId: row.tenant_id,
    collaborationId: row.collaboration_id,
    matterId: row.matter_id,
    createdBy: { type: row.created_by_type, id: row.created_by_id },
    createdAt: row.created_at
  };
  if (!validateCollaborationMatterBinding(binding)) throw matterUnavailable();
  return binding;
}

/** Legacy buildMatterWorkspaceFields. */
function buildWorkspaceFields(row: {
  priority: MatterPriority;
  external: boolean;
  tags: string[] | string;
  due_at: Date | null;
  stages: MatterStage[] | string;
  stage_key: string;
}): MatterWorkspaceFields {
  const fields = defaultMatterWorkspaceFields();
  fields.priority = row.priority === ('' as MatterPriority) ? 'normal' : row.priority;
  fields.external = row.external;
  fields.dueAt = row.due_at;
  fields.stageKey = row.stage_key;
  fields.tags = jsonArray<string>(row.tags);
  fields.stages = jsonArray<MatterStage>(row.stages);
  return fields;
}

/** Legacy buildMatterMemberBriefs: an unreadable payload degrades to no
 * avatars instead of failing the whole read. */
function buildMemberBriefs(
  payload: { id: string; name: string; role: string }[] | string
): MatterMemberBrief[] {
  try {
    const records = jsonArray<{ id: string; name: string; role: string }>(payload);
    return records.map((record) => ({
      id: record.id,
      displayName: record.name === '' ? '成员' : record.name,
      role: record.role
    }));
  } catch {
    return [];
  }
}

/** Legacy matterProgressSummary. */
function progressSummary(payload: unknown): string {
  if (payload === null || payload === undefined) return '';
  try {
    const parsed =
      typeof payload === 'string'
        ? (JSON.parse(payload) as { summary?: string })
        : (payload as { summary?: string });
    return typeof parsed.summary === 'string' ? parsed.summary : '';
  } catch {
    return '';
  }
}

function rowToAggregates(row: {
  discussion_count: string;
  todo_count: string;
  pending_count: string;
  progress_type: string | null;
  progress_actor_name: string;
  progress_payload: unknown;
  progress_at: Date | null;
  member_count: string;
  member_briefs: { id: string; name: string; role: string }[] | string;
}): MatterAggregates {
  const aggregates: MatterAggregates = {
    discussionCount: Number(row.discussion_count),
    openTodoCount: Number(row.todo_count),
    pendingDecisionCount: Number(row.pending_count),
    memberCount: Number(row.member_count),
    members: buildMemberBriefs(row.member_briefs),
    latestProgress: null
  };
  if (row.progress_type !== null && row.progress_at !== null) {
    aggregates.latestProgress = {
      type: row.progress_type,
      actorName: row.progress_actor_name,
      summary: progressSummary(row.progress_payload),
      at: row.progress_at
    };
  }
  return aggregates;
}

function rowToSummary(row: SummaryRow): MatterSummary {
  return {
    matter: rowToMatter(row),
    ownerDisplayName: row['owner_display'] as string,
    workspace: buildWorkspaceFields({
      priority: row['priority'] as MatterPriority,
      external: row['external'] as boolean,
      tags: row['tags'] as string[] | string,
      due_at: row['due_at'] as Date | null,
      stages: row['stages'] as MatterStage[] | string,
      stage_key: row['stage_key'] as string
    }),
    aggregates: rowToAggregates({
      discussion_count: row['discussion_count'] as string,
      todo_count: row['todo_count'] as string,
      pending_count: row['pending_count'] as string,
      progress_type: row['progress_type'] as string | null,
      progress_actor_name: row['progress_actor_name'] as string,
      progress_payload: row['progress_payload'],
      progress_at: row['progress_at'] as Date | null,
      member_count: row['member_count'] as string,
      member_briefs: row['member_briefs'] as { id: string; name: string; role: string }[] | string
    })
  };
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export class PgMatterStore
  implements
    MatterStore,
    MatterWorkspaceStore,
    MatterWorkspaceFieldStore,
    MatterCaptureStore,
    MatterCollaborationEntryStore,
    MatterFactStore,
    MatterEvidenceStore,
    MatterRelationReader,
    MatterEntryTransaction
{
  private constructor(
    private readonly querier: Querier,
    private readonly pooled: boolean
  ) {}

  static forPool(pool: Pool): PgMatterStore {
    return new PgMatterStore(pool, true);
  }

  private static forClient(client: PoolClient): PgMatterStore {
    return new PgMatterStore(client, false);
  }

  private async transaction<T>(work: (tx: PgMatterStore) => Promise<T>): Promise<T> {
    // A client-bound instance already runs inside the caller's transaction.
    // (pg Client has its own connect(), so duck-typing cannot tell the two
    // apart — the flag is explicit.)
    if (!this.pooled) return work(this);
    const pool = this.querier as Pool;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      try {
        const result = await work(PgMatterStore.forClient(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    } finally {
      client.release();
    }
  }

  // -- event helpers (legacy appendMatterEvent / insertMatterEvent / notify) --

  private async insertMatterEvent(tenantId: string, event: MatterEvent): Promise<void> {
    await this.querier.query(INSERT_MATTER_EVENT_SQL, [
      event.id,
      tenantId,
      event.matterId,
      event.sequence,
      event.type,
      event.actor.type,
      event.actor.id,
      event.payload,
      event.createdAt
    ]);
  }

  /**
   * Legacy notifyCollaborationMattersSQL: linked workspaces refresh in the
   * same transaction as the Matter fact. The new collaboration schema keeps
   * the monotonic sequence in collaboration_events (MAX(seq)+1 under the
   * collaboration row lock taken by the UPDATE).
   */
  private async notifyCollaborationMatters(tenantId: string, event: MatterEvent): Promise<void> {
    const changed = await this.querier.query<{ id: string }>(TOUCH_LINKED_COLLABORATIONS_SQL, [
      tenantId,
      event.matterId,
      event.createdAt
    ]);
    for (const row of changed.rows) {
      await this.querier.query(INSERT_COLLABORATION_EVENT_SQL, [
        row.id,
        COLLABORATION_MATTERS_CHANGED_EVENT,
        JSON.stringify({ matterId: event.matterId }),
        event.createdAt
      ]);
    }
  }

  /** Legacy appendCollaborationMatterFact for the directly affected
   * collaboration (including one that was just unbound). */
  private async appendCollaborationMatterFact(
    tenantId: string,
    collaborationId: string,
    type: string,
    source: MatterEvent
  ): Promise<void> {
    await this.querier.query(TOUCH_COLLABORATION_SQL, [
      tenantId,
      collaborationId,
      source.createdAt
    ]);
    await this.querier.query(INSERT_COLLABORATION_EVENT_SQL, [
      collaborationId,
      type,
      JSON.stringify({ matterId: source.matterId }),
      source.createdAt
    ]);
  }

  /** Legacy appendMatterEvent. */
  private async appendMatterEvent(tenantId: string, event: MatterEvent): Promise<void> {
    let versionIncrement = 1;
    // These commands already advanced the owning row while saving their fact.
    if (
      event.type === 'matter.updated' ||
      event.type === 'matter.memory_updated' ||
      event.type === 'matter.workspace_updated' ||
      event.type === 'matter.completed'
    ) {
      versionIncrement = 0;
    }
    const allocated = await this.querier.query<{ next_event_sequence: string }>(
      ALLOCATE_MATTER_SEQUENCE_SQL,
      [tenantId, event.matterId, versionIncrement, event.createdAt]
    );
    const row = allocated.rows[0];
    if (!row) throw notFound();
    event.sequence = Number(row.next_event_sequence);
    await this.insertMatterEvent(tenantId, event);
    await this.notifyCollaborationMatters(tenantId, event);
  }

  // -- facts + evidence (legacy matter_state.go / matter_evidence_observation.go) --

  /** Legacy lockMatterEventScope: membership-checked row lock on the matter. */
  private async lockMatterEventScope(
    tenantId: string,
    matterId: string,
    userId: string
  ): Promise<void> {
    const result = await this.querier.query<{ id: string }>(LOCK_MATTER_EVENT_SCOPE_SQL, [
      tenantId,
      matterId,
      userId
    ]);
    if (!result.rows[0]) throw notFound();
  }

  async loadMatterFacts(actor: MatterActor, matterId: string): Promise<MatterFact[]> {
    try {
      const result = await this.querier.query<MatterFactRow>(LOAD_MATTER_FACTS_SQL, [
        actor.tenantId,
        actor.userId,
        matterId
      ]);
      return result.rows.map((row) => rowToFact(row, actor.tenantId));
    } catch (error) {
      mapMatterError(error);
    }
  }

  /**
   * Legacy ApplyMatterFacts: lock the matter row, load the fact history, fold
   * the caller's transition and persist fact rows, revision bump and audit
   * event in one transaction. Concurrent writers block on the row lock; the
   * optimistic fact_revision fence aborts a writer that raced, without
   * partial writes.
   */
  async applyMatterFacts(
    actor: MatterActor,
    matterId: string,
    apply: (current: MatterFact[]) => MatterFactApplication
  ): Promise<MatterFact[]> {
    return this.transaction((tx) => tx.applyMatterFactsLocked(actor, matterId, apply));
  }

  /** Legacy applyMatterFactsInTransaction (must run inside a transaction). */
  private async applyMatterFactsLocked(
    actor: MatterActor,
    matterId: string,
    apply: (current: MatterFact[]) => MatterFactApplication
  ): Promise<MatterFact[]> {
    await this.lockMatterEventScope(actor.tenantId, matterId, actor.userId);
    const locked = await this.querier.query<{ fact_revision: string }>(LOCK_MATTER_FOR_FACTS_SQL, [
      actor.tenantId,
      matterId
    ]);
    const lockRow = locked.rows[0];
    if (!lockRow) throw notFound();
    const factRevision = Number(lockRow.fact_revision);
    const current = await this.loadMatterFacts(actor, matterId);
    const prior = new Map<string, MatterFact>();
    for (const fact of current) {
      prior.set(fact.id, {
        ...fact,
        value:
          fact.value === undefined ? undefined : (JSON.parse(JSON.stringify(fact.value)) as unknown)
      });
    }
    const application = apply(current);
    if (
      application.facts.length === 0 &&
      !(prior.size === 0 && application.eventType === 'evidence_observed')
    ) {
      throw matterInvalid();
    }
    const seen = new Set<string>();
    let changes = 0;
    for (const fact of application.facts) {
      if (
        !validateMatterFact(fact) ||
        fact.tenantId !== actor.tenantId ||
        fact.matterId !== matterId
      ) {
        throw matterInvalid();
      }
      if (seen.has(fact.id)) throw matterInvalid();
      seen.add(fact.id);
      const original = prior.get(fact.id);
      if (original !== undefined) {
        if (!sameMatterFactVersion(original, fact)) throw matterConflict();
        if (original.validity === fact.validity) continue;
        const updated = await this.querier.query(UPDATE_MATTER_FACT_VALIDITY_SQL, [
          actor.tenantId,
          matterId,
          fact.id,
          fact.validity,
          original.validity
        ]);
        if (updated.rowCount !== 1) throw matterConflict();
        changes += 1;
        continue;
      }
      // Legacy inserts []byte(fact.Value): an empty RawMessage degrades to a
      // NULL rejected by the NOT NULL column — value-less fact writes fail at
      // the store in both systems.
      const inserted = await this.querier.query(UPSERT_MATTER_FACT_SQL, [
        fact.tenantId,
        fact.id,
        fact.matterId,
        fact.kind,
        fact.key,
        fact.value === undefined ? null : JSON.stringify(fact.value),
        fact.summary,
        fact.sourceRef,
        fact.occurredAt,
        fact.recordedAt,
        fact.revision,
        fact.validity,
        fact.supersedes,
        fact.recordedBy.type,
        fact.recordedBy.id
      ]);
      if (inserted.rowCount !== 1) throw matterConflict();
      changes += 1;
    }
    for (const id of prior.keys()) {
      if (!seen.has(id)) throw matterConflict();
    }
    // Replaying evidence that already made these facts pending is a no-op.
    if (changes === 0) return application.facts;
    const allocated = await this.querier.query<{ next_event_sequence: string }>(
      ALLOCATE_MATTER_FACT_SEQUENCE_SQL,
      [actor.tenantId, matterId]
    );
    const sequenceRow = allocated.rows[0];
    if (!sequenceRow) throw notFound();
    const sequence = Number(sequenceRow.next_event_sequence);
    let { sourceRef, occurredAt, recordedAt } = application;
    if (sourceRef === '') {
      // Older internal callers for statement writes have the source in the
      // newly appended fact. An observation has no such fact to infer from.
      for (const fact of application.facts) {
        if (fact.id === application.factId) {
          sourceRef = fact.sourceRef;
          occurredAt = fact.occurredAt;
          recordedAt = fact.recordedAt;
          break;
        }
      }
    }
    if (
      sourceRef === '' ||
      Number.isNaN(occurredAt.getTime()) ||
      Number.isNaN(recordedAt.getTime())
    ) {
      throw matterInvalid();
    }
    const evidence: Record<string, unknown> = {
      factId: application.factId,
      eventType: application.eventType,
      sourceRef,
      occurredAt: occurredAt.toISOString(),
      recordedAt: recordedAt.toISOString(),
      affectedKeys: application.affectedKeys
    };
    if (application.evidenceEventId !== '') {
      evidence['evidenceEventId'] = application.evidenceEventId;
      evidence['sourceMatterId'] = application.sourceMatterId;
    }
    const now = recordedAt;
    const eventId = `matter-fact-event-${sequence}-${application.factId}`;
    await this.querier.query(INSERT_MATTER_FACT_EVENT_SQL, [
      eventId,
      actor.tenantId,
      matterId,
      sequence,
      'human',
      actor.userId,
      JSON.stringify(evidence),
      now
    ]);
    const bumped = await this.querier.query<{ fact_revision: string }>(
      BUMP_MATTER_FACT_REVISION_SQL,
      [actor.tenantId, matterId, now, factRevision]
    );
    if (!bumped.rows[0]) throw matterConflict();
    if (application.evidenceEventId !== '') {
      await this.notifyCollaborationMatters(actor.tenantId, {
        id: eventId,
        matterId,
        type: 'fact_recorded',
        sequence,
        actor: { type: 'human', id: actor.userId },
        payload: JSON.stringify(evidence),
        createdAt: now
      });
    }
    return application.facts;
  }

  /**
   * Legacy ApplyMatterEvidence: locks the bounded visible dependency graph in
   * stable order and commits all applications plus the source receipt
   * atomically. Replays never call apply again.
   */
  async applyMatterEvidence(
    actor: MatterActor,
    matterId: string,
    observation: MatterEvidenceObservation,
    apply: (
      matterId: string,
      current: MatterFact[],
      impact: MatterImpact | null
    ) => MatterFactApplication
  ): Promise<MatterFact[]> {
    if (
      actor.tenantId === '' ||
      actor.userId === '' ||
      matterId === '' ||
      observation.eventId === '' ||
      observation.journalId === '' ||
      observation.requestDigest.length !== 64 ||
      observation.sourceRef === '' ||
      observation.affectedKeys.length === 0 ||
      Number.isNaN(observation.occurredAt.getTime()) ||
      Number.isNaN(observation.recordedAt.getTime())
    ) {
      throw matterInvalid();
    }
    return this.transaction(async (tx) => {
      await tx.getAccessible(actor, matterId);
      // Committed receipts are immutable. A retry needs access to the source
      // but never re-discovers a new impact scope or consumes later
      // confirmations.
      if (await tx.matterEvidenceReceived(actor, matterId, observation)) {
        await tx.lockMatterEventScope(actor.tenantId, matterId, actor.userId);
        return tx.loadMatterFacts(actor, matterId);
      }
      const relations = await tx.listAccessibleMatterRelations(actor, matterId);
      const impacts = propagateMatterImpact(relations, matterId, observation.affectedKeys);
      const byMatter = new Map<string, MatterImpact>();
      const scope = [matterId];
      for (const impact of impacts) {
        scope.push(impact.matterId);
        byMatter.set(impact.matterId, impact);
      }
      scope.sort();
      for (const targetId of scope) {
        await tx.lockMatterEventScope(actor.tenantId, targetId, actor.userId);
      }
      // A concurrent delivery may have committed while this transaction
      // waited.
      if (await tx.matterEvidenceReceived(actor, matterId, observation)) {
        return tx.loadMatterFacts(actor, matterId);
      }
      const lockedRelations = await tx.listAccessibleMatterRelations(actor, matterId);
      const lockedImpacts = propagateMatterImpact(
        lockedRelations,
        matterId,
        observation.affectedKeys
      );
      if (!sameMatterEvidenceImpacts(impacts, lockedImpacts)) {
        // Retry from a fresh scope; do not acquire new locks out of order.
        throw matterConflict();
      }
      const relationVersions = new Map<string, number>();
      for (const relation of lockedRelations) relationVersions.set(relation.id, relation.version);
      for (const relation of relations) {
        const version = relationVersions.get(relation.id);
        if (version !== undefined && version !== relation.version) throw matterConflict();
      }
      let sourceFacts: MatterFact[] = [];
      const applications: Record<string, unknown>[] = [];
      for (const targetId of scope) {
        const changedIds: string[] = [];
        let application: MatterFactApplication | null = null;
        const facts = await tx.applyMatterFactsLocked(actor, targetId, (current) => {
          const priorValidity = new Map<string, MatterFact['validity']>();
          for (const fact of current) priorValidity.set(fact.id, fact.validity);
          application = apply(targetId, current, byMatter.get(targetId) ?? null);
          for (const fact of application.facts) {
            if (priorValidity.get(fact.id) !== fact.validity) changedIds.push(fact.id);
          }
          return application;
        });
        if (targetId === matterId) sourceFacts = facts;
        changedIds.sort();
        const reasons: Record<string, unknown>[] = [];
        let depth = 0;
        const impact = byMatter.get(targetId);
        if (impact !== undefined) {
          depth = impact.depth;
          for (const reason of impact.reasons) {
            reasons.push({
              relationId: reason.relationId,
              relationVersion: relationVersions.get(reason.relationId) ?? 0,
              kind: reason.kind,
              fromMatter: reason.fromMatter,
              toMatter: reason.toMatter,
              affectedKey: reason.affectedKey
            });
          }
        }
        if (application === null) throw matterUnavailable();
        const applied: MatterFactApplication = application;
        applications.push({
          matterId: targetId,
          depth,
          affectedKeys: applied.affectedKeys,
          changedFactIds: changedIds,
          reasons
        });
      }
      const payload = JSON.stringify({
        eventId: observation.eventId,
        requestDigest: observation.requestDigest,
        sourceRef: observation.sourceRef,
        affectedKeys: observation.affectedKeys,
        occurredAt: observation.occurredAt.toISOString(),
        recordedAt: observation.recordedAt.toISOString(),
        applications
      });
      await tx.appendMatterEvent(actor.tenantId, {
        id: observation.journalId,
        matterId,
        type: 'matter.evidence_received',
        sequence: 0,
        actor: { type: 'human', id: actor.userId },
        payload,
        createdAt: observation.recordedAt
      });
      return sourceFacts;
    });
  }

  /** Legacy matterEvidenceReceived: immutable receipt with digest fence. */
  private async matterEvidenceReceived(
    actor: MatterActor,
    matterId: string,
    observation: MatterEvidenceObservation
  ): Promise<boolean> {
    const result = await this.querier.query<{ request_digest: string | null }>(
      SELECT_MATTER_EVIDENCE_RECEIPT_SQL,
      [actor.tenantId, matterId, observation.journalId]
    );
    const row = result.rows[0];
    if (!row) return false;
    if (row.request_digest !== observation.requestDigest) throw matterConflict();
    return true;
  }

  /** Legacy ListAccessibleMatterRelations (read side for evidence). */
  async listAccessibleMatterRelations(
    actor: MatterActor,
    matterId: string
  ): Promise<MatterRelation[]> {
    try {
      const result = await this.querier.query<MatterRelationRow>(
        SELECT_MATTER_RELATIONS_BY_NODE_SQL,
        [actor.tenantId, actor.userId, matterId, MATTER_IMPACT_MAX_DEPTH]
      );
      return result.rows.map(rowToRelation);
    } catch (error) {
      mapMatterError(error);
    }
  }

  // -- core aggregate (legacy matter.go) --

  async create(
    actor: MatterActor,
    item: Matter,
    owner: MatterMemberRecord,
    event: MatterEvent
  ): Promise<Matter> {
    try {
      return await this.transaction(async (tx) => {
        await tx.querier.query(INSERT_MATTER_SQL, [
          item.id,
          item.tenantId,
          item.kind,
          item.title,
          item.description,
          item.factRevision,
          item.accountableOwner.type,
          item.accountableOwner.id,
          JSON.stringify(item.businessObjectRefs),
          JSON.stringify(item.policyRefs),
          item.closurePolicyRef,
          item.state,
          item.rowVersion,
          item.createdAt,
          item.updatedAt
        ]);
        await tx.querier.query(INSERT_MATTER_OWNER_SQL, [
          actor.tenantId,
          owner.matterId,
          owner.principal.type,
          owner.principal.id,
          owner.role,
          owner.status,
          owner.addedBy.type,
          owner.addedBy.id,
          owner.joinedAt,
          owner.leftAt,
          owner.rowVersion
        ]);
        // The create event carries caller-assigned sequence 1 and does not
        // touch linked workspaces (none can exist yet).
        await tx.insertMatterEvent(actor.tenantId, event);
        return item;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async listAccessible(actor: MatterActor, limit: number): Promise<Matter[]> {
    try {
      const result = await this.querier.query(SELECT_ACCESSIBLE_MATTERS_SQL, [
        actor.tenantId,
        actor.userId,
        limit
      ]);
      return result.rows.map(rowToMatter);
    } catch (error) {
      mapMatterError(error);
    }
  }

  async getAccessible(actor: MatterActor, matterId: string): Promise<Matter> {
    const result = await this.querier
      .query(SELECT_ACCESSIBLE_MATTER_SQL, [actor.tenantId, actor.userId, matterId])
      .catch(mapMatterError);
    const row = result.rows[0];
    if (!row) throw notFound();
    return rowToMatter(row);
  }

  async getOwned(actor: MatterActor, matterId: string): Promise<Matter> {
    const result = await this.querier
      .query(SELECT_OWNED_MATTER_SQL, [actor.tenantId, actor.userId, matterId])
      .catch(mapMatterError);
    const row = result.rows[0];
    if (!row) throw notFound();
    return rowToMatter(row);
  }

  async updateOwned(
    actor: MatterActor,
    item: Matter,
    expectedRowVersion: number,
    event: MatterEvent
  ): Promise<Matter> {
    try {
      return await this.transaction(async (tx) => {
        const updated = await tx.querier.query(UPDATE_OWNED_MATTER_SQL, [
          actor.tenantId,
          actor.userId,
          item.id,
          item.kind,
          item.title,
          item.description,
          item.factRevision,
          JSON.stringify(item.businessObjectRefs),
          JSON.stringify(item.policyRefs),
          item.closurePolicyRef,
          item.state,
          item.rowVersion,
          item.updatedAt,
          expectedRowVersion
        ]);
        const row = updated.rows[0];
        if (!row) throw matterConflict();
        const result = rowToMatter(row);
        await tx.appendMatterEvent(actor.tenantId, event);
        return result;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async listMembers(actor: MatterActor, matterId: string): Promise<MatterMemberRecord[]> {
    try {
      const result = await this.querier.query<MemberRow>(LIST_MATTER_MEMBERS_SQL, [
        actor.tenantId,
        actor.userId,
        matterId
      ]);
      return result.rows.map(rowToMember);
    } catch (error) {
      mapMatterError(error);
    }
  }

  async addMember(
    actor: MatterActor,
    record: MatterMemberRecord,
    event: MatterEvent
  ): Promise<MatterMemberRecord> {
    try {
      return await this.transaction(async (tx) => {
        const locked = await tx.querier.query(LOCK_OWNED_MATTER_SQL, [
          actor.tenantId,
          actor.userId,
          record.matterId
        ]);
        if (locked.rows.length === 0) throw notFound();
        const inserted = await tx.querier.query<MemberRow>(ADD_MATTER_MEMBER_SQL, [
          actor.tenantId,
          record.matterId,
          record.principal.type,
          record.principal.id,
          record.role,
          record.addedBy.type,
          record.addedBy.id,
          record.joinedAt
        ]);
        const row = inserted.rows[0];
        // No row: the account is missing/inactive or the membership is live.
        if (!row) throw matterConflict();
        const result = rowToMember(row);
        await tx.appendMatterEvent(actor.tenantId, event);
        return result;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async removeMember(
    actor: MatterActor,
    record: MatterMemberRecord,
    event: MatterEvent
  ): Promise<MatterMemberRecord> {
    try {
      return await this.transaction(async (tx) => {
        const locked = await tx.querier.query(LOCK_OWNED_MATTER_SQL, [
          actor.tenantId,
          actor.userId,
          record.matterId
        ]);
        if (locked.rows.length === 0) throw notFound();
        const updated = await tx.querier.query<MemberRow>(REMOVE_MATTER_MEMBER_SQL, [
          actor.tenantId,
          actor.userId,
          record.matterId,
          record.principal.id,
          record.leftAt
        ]);
        const row = updated.rows[0];
        if (!row) throw notFound();
        const result = rowToMember(row);
        await tx.appendMatterEvent(actor.tenantId, event);
        return result;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async bindCollaboration(
    actor: MatterActor,
    binding: CollaborationMatterBinding,
    event: MatterEvent
  ): Promise<CollaborationMatterBinding> {
    try {
      return await this.transaction(async (tx) => {
        const authority = await tx.querier.query(BIND_COLLABORATION_MATTER_AUTHORITY_SQL, [
          actor.tenantId,
          actor.userId,
          binding.matterId,
          binding.collaborationId
        ]);
        if (authority.rows.length === 0) throw notFound();
        await tx.querier.query(INSERT_COLLABORATION_MATTER_BINDING_SQL, [
          binding.id,
          actor.tenantId,
          binding.collaborationId,
          binding.matterId,
          binding.createdBy.type,
          binding.createdBy.id,
          binding.createdAt
        ]);
        await tx.appendMatterEvent(actor.tenantId, event);
        await tx.appendCollaborationMatterFact(
          actor.tenantId,
          binding.collaborationId,
          COLLABORATION_MATTER_BOUND_EVENT,
          event
        );
        return binding;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async unbindCollaboration(
    actor: MatterActor,
    collaborationId: string,
    matterId: string,
    removedAt: Date,
    event: MatterEvent
  ): Promise<CollaborationMatterBinding> {
    try {
      return await this.transaction(async (tx) => {
        const authority = await tx.querier.query(BIND_COLLABORATION_MATTER_AUTHORITY_SQL, [
          actor.tenantId,
          actor.userId,
          matterId,
          collaborationId
        ]);
        if (authority.rows.length === 0) throw notFound();
        const removed = await tx.querier.query<BindingRow>(
          REMOVE_COLLABORATION_MATTER_BINDING_SQL,
          [actor.tenantId, actor.userId, collaborationId, matterId, removedAt]
        );
        const row = removed.rows[0];
        if (!row) throw notFound();
        const result = rowToBinding(row);
        await tx.appendMatterEvent(actor.tenantId, event);
        await tx.appendCollaborationMatterFact(
          actor.tenantId,
          collaborationId,
          COLLABORATION_MATTER_UNBOUND_EVENT,
          event
        );
        return result;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async collaborationContext(
    actor: MatterActor,
    collaborationId: string
  ): Promise<MatterContextRecord[]> {
    try {
      const result = await this.querier.query(COLLABORATION_MATTER_CONTEXT_SQL, [
        actor.tenantId,
        actor.userId,
        collaborationId
      ]);
      return result.rows.map((row): MatterContextRecord => {
        const summary = rowToSummary(row);
        const binding = rowToBinding({
          id: row['binding_id'] as string,
          tenant_id: row['binding_tenant_id'] as string,
          collaboration_id: row['binding_collaboration_id'] as string,
          matter_id: row['binding_matter_id'] as string,
          created_by_type: row['binding_created_by_type'] as 'human',
          created_by_id: row['binding_created_by_id'] as string,
          created_at: row['binding_created_at'] as Date
        } as BindingRow);
        return {
          matter: summary.matter,
          binding,
          activeGoalBindings: Number(row['active_goal_bindings']),
          ownerDisplayName: summary.ownerDisplayName,
          workspace: summary.workspace,
          aggregates: summary.aggregates
        };
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  // -- query / summary (legacy matter_query.go) --

  async queryAccessible(actor: MatterActor, filter: MatterQueryFilter): Promise<MatterSummary[]> {
    try {
      const result = await this.querier.query(QUERY_ACCESSIBLE_MATTERS_SQL, [
        actor.tenantId,
        actor.userId,
        filter.relationship,
        filter.state,
        filter.keyword,
        filter.after ? filter.after.updatedAt : null,
        filter.after ? filter.after.id : '',
        filter.limit
      ]);
      return result.rows.map(rowToSummary);
    } catch (error) {
      mapMatterError(error);
    }
  }

  async getAccessibleSummary(actor: MatterActor, matterId: string): Promise<MatterSummary> {
    const result = await this.querier
      .query(GET_ACCESSIBLE_MATTER_SUMMARY_SQL, [actor.tenantId, actor.userId, matterId])
      .catch(mapMatterError);
    const row = result.rows[0];
    if (!row) throw notFound();
    return rowToSummary(row);
  }

  // -- memory / complete / events (legacy matter_workspace.go) --

  async readMemory(actor: MatterActor, matterId: string): Promise<MatterMemoryView> {
    const result = await this.querier
      .query<MemoryRow>(READ_MATTER_MEMORY_SQL, [actor.tenantId, actor.userId, matterId])
      .catch(mapMatterError);
    const row = result.rows[0];
    if (!row) throw notFound();
    return {
      memory: {
        matterId: row.id,
        text: row.content,
        revision: Number(row.revision),
        updatedBy: row.updated_by_id,
        updatedAt: row.updated_at
      },
      canEdit: row.can_edit
    };
  }

  async saveMemory(
    actor: MatterActor,
    memory: MatterMemorySnapshot,
    expected: number,
    event: MatterEvent
  ): Promise<MatterMemoryView> {
    try {
      return await this.transaction(async (tx) => {
        const current = await tx.querier.query<MemoryRow>(LOCK_MATTER_MEMORY_SQL, [
          actor.tenantId,
          actor.userId,
          memory.matterId
        ]);
        const row = current.rows[0];
        if (!row) throw notFound();
        if (!row.can_edit) {
          throw new MatterError(
            'matter_memory_edit_forbidden',
            '只有进行中事项的负责人或参与者可以编辑事项记忆。'
          );
        }
        if (Number(row.revision) !== expected || memory.revision !== expected + 1) {
          throw matterConflict();
        }
        const saved = await tx.querier.query(SAVE_MATTER_MEMORY_SQL, [
          actor.tenantId,
          memory.matterId,
          memory.text,
          memory.revision,
          actor.userId,
          memory.updatedAt,
          expected
        ]);
        if (saved.rows.length === 0) throw matterConflict();
        await tx.querier.query(TOUCH_MATTER_MEMORY_SQL, [
          actor.tenantId,
          memory.matterId,
          memory.updatedAt
        ]);
        await tx.appendMatterEvent(actor.tenantId, event);
        return { memory, canEdit: true };
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async complete(
    actor: MatterActor,
    matterId: string,
    expected: number,
    event: MatterEvent
  ): Promise<Matter> {
    try {
      return await this.transaction(async (tx) => {
        const locked = await tx.querier.query(LOCK_OWNED_MATTER_SQL, [
          actor.tenantId,
          actor.userId,
          matterId
        ]);
        if (locked.rows.length === 0) throw notFound();
        const updated = await tx.querier.query(COMPLETE_MATTER_SQL, [
          actor.tenantId,
          actor.userId,
          matterId,
          expected,
          event.createdAt
        ]);
        const row = updated.rows[0];
        if (!row) {
          throw new MatterError(
            'matter_completion_blocked',
            '事项已变化，或仍有运行/必需目标未完成。请刷新后检查目标及验收规则。'
          );
        }
        const result = rowToMatter(row);
        await tx.appendMatterEvent(actor.tenantId, event);
        return result;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async events(
    actor: MatterActor,
    matterId: string,
    after: number,
    limit: number
  ): Promise<MatterEvent[]> {
    await this.getAccessible(actor, matterId);
    try {
      const result = await this.querier.query<EventRow>(MATTER_EVENTS_SQL, [
        actor.tenantId,
        actor.userId,
        matterId,
        after,
        limit
      ]);
      return result.rows.map((row) => ({
        id: row.event_id,
        matterId: row.matter_id,
        type: row.event_type,
        sequence: Number(row.sequence),
        actor: { type: row.actor_type, id: row.actor_id },
        // pg returns jsonb parsed; the port keeps the legacy raw-text shape.
        payload: typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload ?? {}),
        createdAt: row.created_at
      }));
    } catch (error) {
      mapMatterError(error);
    }
  }

  // -- workspace fields + stats (legacy matter_workspace_fields.go) --

  async readWorkspace(actor: MatterActor, matterId: string): Promise<MatterWorkspaceSnapshot> {
    const result = await this.querier
      .query(READ_MATTER_WORKSPACE_SQL, [actor.tenantId, actor.userId, matterId])
      .catch(mapMatterError);
    const row = result.rows[0];
    if (!row) throw notFound();
    return {
      fields: buildWorkspaceFields({
        priority: row['priority'] as MatterPriority,
        external: row['external'] as boolean,
        tags: row['tags'] as string[] | string,
        due_at: row['due_at'] as Date | null,
        stages: row['stages'] as MatterStage[] | string,
        stage_key: row['stage_key'] as string
      }),
      rowVersion: Number(row['row_version']),
      state: row['state'] as Matter['state']
    };
  }

  async updateWorkspace(
    actor: MatterActor,
    matterId: string,
    expectedRowVersion: number,
    fields: MatterWorkspaceFields,
    event: MatterEvent
  ): Promise<{ fields: MatterWorkspaceFields; rowVersion: number }> {
    try {
      return await this.transaction(async (tx) => {
        const updated = await tx.querier.query(UPDATE_MATTER_WORKSPACE_SQL, [
          actor.tenantId,
          actor.userId,
          matterId,
          fields.priority,
          fields.external,
          JSON.stringify(fields.tags),
          fields.dueAt,
          JSON.stringify(fields.stages),
          fields.stageKey,
          event.createdAt,
          expectedRowVersion
        ]);
        const row = updated.rows[0];
        if (!row) throw matterConflict();
        const stored = buildWorkspaceFields({
          priority: row['priority'] as MatterPriority,
          external: row['external'] as boolean,
          tags: row['tags'] as string[] | string,
          due_at: row['due_at'] as Date | null,
          stages: row['stages'] as MatterStage[] | string,
          stage_key: row['stage_key'] as string
        });
        await tx.appendMatterEvent(actor.tenantId, event);
        return { fields: stored, rowVersion: Number(row['row_version']) };
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  async matterStats(actor: MatterActor): Promise<MatterStats> {
    const result = await this.querier
      .query(MATTER_STATS_SQL, [actor.tenantId, actor.userId])
      .catch(mapMatterError);
    const row = result.rows[0];
    if (!row) throw matterUnavailable();
    return {
      needsAction: Number(row['needs_action']),
      inProgress: Number(row['in_progress']),
      waiting: Number(row['waiting']),
      completedRecent: Number(row['completed_recent'])
    };
  }

  // -- capture (legacy matter_capture.go) --

  async capture(
    actor: MatterActor,
    key: string,
    digest: string,
    collaborationId: string,
    sourceRunId: string,
    sourceMatter: CaptureMatterSource | null,
    create: (tx: MatterStore & MatterWorkspaceStore) => Promise<CapturedMatter>
  ): Promise<CapturedMatter> {
    try {
      return await this.transaction(async (tx) => {
        if (sourceMatter !== null) {
          // Legacy selectAccessibleMatterSQL ... FOR SHARE OF matter,member.
          const source = await tx.querier.query(
            `${SELECT_ACCESSIBLE_MATTER_SQL} FOR SHARE OF matter,member`,
            [actor.tenantId, actor.userId, sourceMatter.matterId]
          );
          const row = source.rows[0];
          if (!row) throw notFound();
          const current = rowToMatter(row);
          if (
            current.rowVersion !== sourceMatter.rowVersion ||
            current.factRevision !== sourceMatter.factRevision
          ) {
            throw matterConflict();
          }
        }
        // Membership is checked even for a replay, and locked through commit.
        const membership = await tx.querier.query(CAPTURE_MEMBERSHIP_SQL, [
          actor.tenantId,
          collaborationId,
          actor.userId
        ]);
        if (membership.rows.length === 0) throw notFound();
        if (sourceRunId !== '') {
          const run = await tx.querier.query(CAPTURE_SOURCE_RUN_SQL, [
            actor.tenantId,
            sourceRunId,
            collaborationId
          ]);
          if (run.rows.length === 0) throw notFound();
        }
        await tx.querier.query(INSERT_CAPTURE_REQUEST_SQL, [
          actor.tenantId,
          actor.userId,
          key,
          digest
        ]);
        const locked = await tx.querier.query<{ request_digest: string; result: unknown }>(
          LOCK_CAPTURE_REQUEST_SQL,
          [actor.tenantId, actor.userId, key]
        );
        const saved = locked.rows[0];
        if (!saved) throw notFound();
        if (saved.request_digest !== digest) {
          throw new MatterError(
            'matter_capture_request_conflict',
            '这次提交已使用不同内容，请核对原事项。'
          );
        }
        if (saved.result !== null && saved.result !== undefined) {
          // Replay: return the stored body after reauthorizing access.
          const body = (
            typeof saved.result === 'string' ? JSON.parse(saved.result) : saved.result
          ) as {
            Matter: { ID: string };
            matter?: { matterId?: string };
          };
          const matterId = body.Matter?.ID ?? body.matter?.matterId ?? '';
          const replay: CapturedMatter = {
            matter: await tx.getAccessible(actor, matterId),
            goalOutcome: (body as { GoalOutcome?: string }).GoalOutcome ?? 'pending'
          };
          return replay;
        }
        const result = await create(tx);
        // The stored replay body keeps the legacy Go field names so a migrated
        // capture table stays byte-compatible.
        const stored = {
          Matter: {
            ID: result.matter.id,
            TenantID: result.matter.tenantId,
            Kind: result.matter.kind,
            Title: result.matter.title,
            Description: result.matter.description,
            FactRevision: result.matter.factRevision,
            AccountableOwner: {
              Type: result.matter.accountableOwner.type,
              ID: result.matter.accountableOwner.id
            },
            BusinessObjectRefs: result.matter.businessObjectRefs,
            PolicyRefs: result.matter.policyRefs,
            ClosurePolicyRef: result.matter.closurePolicyRef,
            State: result.matter.state,
            CreatedAt: result.matter.createdAt.toISOString(),
            UpdatedAt: result.matter.updatedAt.toISOString(),
            RowVersion: result.matter.rowVersion
          },
          GoalOutcome: result.goalOutcome
        };
        await tx.querier.query(SAVE_CAPTURE_RESULT_SQL, [
          actor.tenantId,
          actor.userId,
          key,
          JSON.stringify(stored)
        ]);
        return result;
      });
    } catch (error) {
      mapMatterError(error);
    }
  }

  // -- collaboration entry (legacy matter_collaboration_entry.go) --

  async openMatterCollaboration(
    actor: MatterActor,
    matterId: string,
    create: (tx: MatterEntryTransaction, matter: Matter) => Promise<string>
  ): Promise<{ matter: Matter; collaborationId: string; created: boolean }> {
    let entry: { matter: Matter; collaborationId: string; created: boolean };
    try {
      entry = await this.transaction(async (tx) => {
        // Serialize only this entry command, across connections and processes.
        await tx.querier.query(ENTRY_ADVISORY_LOCK_SQL, [actor.tenantId, matterId]);
        const matter = await tx.getAccessible(actor, matterId);
        const existing = await tx.querier.query<{ id: string }>(
          SELECT_MATTER_ENTRY_COLLABORATION_SQL,
          [actor.tenantId, actor.userId, matterId]
        );
        const found = existing.rows[0];
        if (found) return { matter, collaborationId: found.id, created: false };
        if (
          matter.accountableOwner.type !== 'human' ||
          matter.accountableOwner.id !== actor.userId
        ) {
          throw new MatterError(
            'matter_collaboration_entry_unavailable',
            '请事项负责人将你加入关联协作，再继续处理。'
          );
        }
        // Acquire the complete write set without waiting: admission may already
        // hold a collaboration and be waiting for this matter. NOWAIT rolls
        // this entry back instead of introducing a lock cycle.
        const locked = await tx.querier.query(
          `${SELECT_ACCESSIBLE_MATTER_SQL} FOR UPDATE OF matter NOWAIT FOR SHARE OF member NOWAIT`,
          [actor.tenantId, actor.userId, matterId]
        );
        if (locked.rows.length === 0) throw notFound();
        await tx.querier.query(LOCK_LINKED_COLLABORATIONS_SQL, [actor.tenantId, matterId]);
        const collaborationId = await create(tx, matter);
        return {
          matter: await tx.getAccessible(actor, matterId),
          collaborationId,
          created: true
        };
      });
    } catch (error) {
      if ((error as { code?: string } | null)?.code === '55P03') {
        throw new MatterError('matter_collaboration_entry_busy', '事项正在更新，请稍后重试。');
      }
      mapMatterError(error);
    }
    return entry;
  }

  /**
   * Legacy CollaborationService.Create as executed inside the entry
   * transaction: collaboration row, owner participant and the two
   * collaboration events the collaboration package emits for a create.
   */
  async insertEntryCollaboration(input: {
    id: string;
    tenantId: string;
    workspaceId: string;
    kind: string;
    purpose: string;
    title: string;
    ownerId: string;
    now: Date;
  }): Promise<void> {
    await this.querier.query(INSERT_ENTRY_COLLABORATION_SQL, [
      input.id,
      input.tenantId,
      input.workspaceId,
      input.kind,
      input.purpose,
      input.title,
      input.now
    ]);
    const participantId = `prt_${input.id.slice(4)}_owner`;
    await this.querier.query(INSERT_ENTRY_OWNER_SQL, [
      participantId,
      input.id,
      input.ownerId,
      input.now
    ]);
    await this.querier.query(INSERT_COLLABORATION_EVENT_SQL, [
      input.id,
      'collaboration.created',
      JSON.stringify({ collaborationId: input.id, kind: input.kind, ownerId: input.ownerId }),
      input.now
    ]);
    await this.querier.query(INSERT_COLLABORATION_EVENT_SQL, [
      input.id,
      'participant.added',
      JSON.stringify({
        participantId,
        principalId: input.ownerId,
        role: 'owner',
        status: 'active'
      }),
      input.now
    ]);
  }
}
