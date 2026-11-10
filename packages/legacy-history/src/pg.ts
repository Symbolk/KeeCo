import type { Pool, PoolClient, QueryResultRow } from 'pg';

import { type MatterFact } from './facts.js';

import {
  MatterError,
  matterUnavailable,
  defaultMatterWorkspaceFields,
  validateCollaborationMatterBinding,
  validateMatter,
  type CollaborationMatterBinding,
  type Matter,
  type MatterActor,
  type MatterAggregates,
  type MatterContextRecord,
  type MatterEvent,
  type MatterMemberBrief,
  type MatterMemberRecord,
  type MatterMemoryView,
  type MatterPriority,
  type MatterQueryFilter,
  type MatterStage,
  type MatterStats,
  type MatterSummary,
  type MatterWorkspaceFields
} from './types.js';

type Querier = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function notFound(): MatterError {
  return new MatterError('resource_not_found', 'Resource not found.');
}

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

const MATTER_COLUMNS = `matter.id,matter.tenant_id,matter.kind,matter.title,
  matter.description,matter.fact_revision,
  matter.accountable_owner_type,matter.accountable_owner_id,
  matter.business_object_refs,matter.policy_refs,
  matter.closure_policy_ref,matter.state,
  matter.created_at,matter.updated_at,matter.row_version`;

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
  binding.session_id AS binding_collaboration_id,binding.matter_id AS binding_matter_id,
  binding.created_by_type AS binding_created_by_type,
  binding.created_by_id AS binding_created_by_id,
  binding.created_at AS binding_created_at,
  ${ACTIVE_GOAL_BINDINGS_COUNT_SQL} AS active_goal_bindings
FROM sessions collaboration
JOIN session_memberships collaboration_member
  ON collaboration_member.session_id=collaboration.id AND collaboration_member.tenant_id=collaboration.tenant_id
JOIN session_matter_bindings binding
  ON binding.tenant_id=collaboration.tenant_id
 AND binding.session_id=collaboration.id AND binding.state='active'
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
  session_id: string;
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
    collaborationId: row.session_id,
    matterId: row.matter_id,
    createdBy: { type: row.created_by_type, id: row.created_by_id },
    createdAt: row.created_at
  };
  if (!validateCollaborationMatterBinding(binding)) throw matterUnavailable();
  return binding;
}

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

export class PgMatterHistoryStore {
  constructor(private readonly querier: Querier) {}
  async goalBindings(actor: MatterActor, matterId: string) {
    await this.getAccessible(actor, matterId);
    const result = await this.querier.query(
      'SELECT id,matter_id,goal_id,current_revision_id,row_version FROM matter_goal_bindings WHERE tenant_id=$1 AND matter_id=$2 ORDER BY created_at,id',
      [actor.tenantId, matterId]
    );
    return result.rows.map((row) => ({
      bindingId: String(row.id),
      matterId: String(row.matter_id),
      goalId: String(row.goal_id),
      currentRevisionId: String(row.current_revision_id),
      rowVersion: Number(row.row_version)
    }));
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
          session_id: row['binding_collaboration_id'] as string,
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
}
