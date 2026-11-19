function inputText(pg: boolean) {
  return pg
    ? "CASE WHEN jsonb_typeof(i.content)='string' THEN i.content#>>'{}' ELSE i.content->>'text' END"
    : "CASE WHEN json_type(i.content)='text' THEN json_extract(i.content,'$') ELSE json_extract(i.content,'$.text') END";
}

/** Signed native statements visible to this member in one Session. Bind user, tenant, Session in that order. */
export function visibleDiscussionNotesSql(
  dialect: 'pg' | 'sqlite',
  scope: 'one' | 'roots' = 'one'
) {
  const pg = dialect === 'pg';
  const latest = `SELECT ev.payload->'recovery'->'ranges' FROM session_events ev
    WHERE ev.session_id=s.id AND ev.type='session.conversation_restored' ORDER BY ev.seq DESC LIMIT 1`;
  const ranges = pg
    ? `jsonb_array_elements(COALESCE((${latest}),'[]'::jsonb)) r(value)`
    : `json_each((${latest})) r`;
  const sql = `selected AS (
    SELECT s.*,m.history_grant,m.history_from_input_seq FROM sessions s JOIN session_memberships m
      ON m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human'
      AND m.principal_id=? AND m.status='active'
    WHERE s.tenant_id=? AND ${scope === 'one' ? 's.id=?' : 's.id IN (SELECT session_id FROM discussion_roots)'} AND s.lifecycle IN ('open','archived')
  ), notes AS NOT MATERIALIZED (
    SELECT i.id,i.session_id,s.title,s.workspace_id,s.policy_revision,s.next_event_seq,i.input_seq,i.actor_id,e.payload->'discussionAuthor'->>'name' AS author_name,
      ${inputText(pg)} AS full_text,substr(e.payload->>'excerpt',1,2000) AS excerpt,e.payload->'discussionRelation'->>'kind' AS relation_kind,
      e.payload->'discussionRelation'->>'inputId' AS parent_id,
      COALESCE(CAST(e.payload->>'sourceInputSeq' AS BIGINT),i.input_seq) AS visible_input_seq,
      COALESCE(e.payload->'discussionRelation'->>'rootInputId',i.id) AS root_id
    FROM selected s JOIN session_inputs i ON i.session_id=s.id AND i.tenant_id=s.tenant_id
    JOIN session_events e ON e.session_id=i.session_id AND e.source_kind='session' AND e.source_id=i.session_id
      AND e.source_event_id='input:' || i.id || ':accepted' AND e.type='input.accepted' AND e.audience='members'
    WHERE i.kind='context' AND i.status='attached' AND i.actor_type='human'
      AND e.actor_type='human' AND e.actor_id=i.actor_id AND e.payload->'discussionAuthor'->>'id'=i.actor_id
      AND (s.history_grant OR COALESCE(CAST(e.payload->>'sourceInputSeq' AS BIGINT),i.input_seq)
           >=COALESCE(s.history_from_input_seq,s.next_input_seq))
      AND NOT EXISTS (SELECT 1 FROM ${ranges} WHERE i.input_seq BETWEEN
        CAST(r.value->>'fromInputSeq' AS BIGINT) AND CAST(r.value->>'throughInputSeq' AS BIGINT))
  )`;
  let parameter = 0;
  return pg ? sql.replace(/\?/g, () => '$' + ++parameter) : sql;
}

export function discussionTargetQuery(
  dialect: 'pg' | 'sqlite',
  actorId: string,
  tenantId: string,
  sessionId: string,
  reference: { kind: 'reply' | 'correction' | 'review'; inputId: string }
) {
  const parameter = (position: number) => (dialect === 'pg' ? '$' + position : '?');
  return {
    sql:
      'WITH ' +
      visibleDiscussionNotesSql(dialect) +
      `
    SELECT root.id AS root_id,root.input_seq AS source_seq,n.policy_revision FROM notes n JOIN notes root ON root.id=n.root_id
    WHERE n.id=${parameter(4)} AND NOT EXISTS
      (SELECT 1 FROM notes changed WHERE changed.parent_id=n.id AND changed.relation_kind='correction')
    ` +
      (reference.kind === 'correction' ? ' AND n.actor_id=' + parameter(5) : ''),
    params: [
      actorId,
      tenantId,
      sessionId,
      reference.inputId,
      ...(reference.kind === 'correction' ? [actorId] : [])
    ]
  };
}

/** Resolve an accepted review against its signed original, on the same snapshot as its consumer. */
export function discussionReviewQuery(
  dialect: 'pg' | 'sqlite',
  tenantId: string,
  sessionId: string,
  actorId: string,
  requestId: string,
  sourceId: string,
  agentId: string,
  revisionId: string
) {
  const pg = dialect === 'pg';
  const p = (n: number) => (pg ? '$' + n : '?');
  // The restored range can include the request even when the earlier source survives.
  const ranges =
    "(SELECT e.payload->'recovery'->'ranges' FROM session_events e WHERE e.session_id=i.session_id AND e.type='session.conversation_restored' ORDER BY e.seq DESC LIMIT 1)";
  const excluded = pg
    ? `jsonb_array_elements(COALESCE(${ranges},'[]'::jsonb)) r(value)`
    : `json_each(${ranges}) r`;
  return {
    sql:
      'WITH ' +
      visibleDiscussionNotesSql(dialect) +
      `
      SELECT n.full_text AS text,n.id AS source_id,n.actor_id,root.id AS root_id,root.input_seq AS source_seq,
        i.input_seq AS request_seq,n.policy_revision,${inputText(pg)} AS instruction,
        i.authority_ceiling->'discussionReview'->>'originalRequestId' AS original_request_id
      FROM selected s JOIN session_inputs i ON i.session_id=s.id AND i.tenant_id=s.tenant_id
      JOIN session_events e ON e.session_id=i.session_id AND e.source_kind='session' AND e.source_id=i.session_id
        AND e.source_event_id='input:' || i.id || ':accepted' AND e.type='input.accepted' AND e.audience='members'
      JOIN notes n ON n.id=e.payload->'discussionRelation'->>'inputId'
      JOIN notes root ON root.id=n.root_id AND root.id=e.payload->'discussionRelation'->>'rootInputId'
      WHERE s.lifecycle='open' AND NOT s.dispatch_paused AND i.id=${p(4)} AND n.id=${p(5)}
        AND s.id=n.session_id AND s.id=root.session_id AND i.actor_type='human' AND i.actor_id=${p(6)}
        AND e.actor_type='human' AND e.actor_id=i.actor_id AND e.payload->'discussionAuthor'->>'id'=i.actor_id
        AND e.payload->'discussionRelation'->>'kind'='review' AND i.kind IN ('advance','queue')
        AND i.status IN ('queued','accepted','runtime_received','applied','processed','failed') AND n.input_seq<i.input_seq
        AND i.authority_ceiling->'discussionReview'->>'inputId'=n.id
        AND CAST(i.authority_ceiling->'discussionReview'->>'policyRevision' AS BIGINT)=s.policy_revision
        AND i.authority_ceiling->'executionBinding'->'agent'->>'agentId'=${p(7)}
        AND i.authority_ceiling->'executionBinding'->'agent'->>'revisionId'=${p(8)}
        AND n.full_text IS NOT NULL AND NOT EXISTS (SELECT 1 FROM notes changed
          WHERE changed.parent_id=n.id AND changed.relation_kind='correction')
        AND NOT EXISTS (SELECT 1 FROM ${excluded} WHERE i.input_seq BETWEEN
          CAST(r.value->>'fromInputSeq' AS BIGINT) AND CAST(r.value->>'throughInputSeq' AS BIGINT))`,
    params: [actorId, tenantId, sessionId, requestId, sourceId, actorId, agentId, revisionId]
  };
}
