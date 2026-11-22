import type { SessionSqliteDatabase } from '@keeco/session';
import type { KeeRuntimeActivity } from '@keeco/contracts';
import type { LocalActor } from '../app-core.js';

// Capture the selected principal when the normal Session runtime admits the run.
// A named agent has its own signature and must never inherit Kee's attribution.
export async function openKeeConversationActivity(db: SessionSqliteDatabase) {
  const recorded = await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
    'kee-conversation-authority'
  ]);
  if (Number(recorded.rows[0]?.version ?? 0) <= 1)
    await db.migrate('kee-conversation-authority', 1, [
      {
        script: true,
        sql: `
    CREATE TABLE kee_conversation_authorities(run_id TEXT PRIMARY KEY,subject_id TEXT NOT NULL REFERENCES kee_subjects(id),
      owner_id TEXT NOT NULL,input_id TEXT NOT NULL,represented_user TEXT NOT NULL,binding TEXT NOT NULL,peer_grant TEXT);
    CREATE TRIGGER kee_bind_conversation_run AFTER INSERT ON agent_runs
      WHEN NEW.run_role='root' AND NEW.authority='personal-local' AND NEW.composition_publication_id IS NULL BEGIN
      INSERT INTO kee_conversation_authorities
      SELECT NEW.id,k.id,o.owner_id,i.id,o.owner_user_id,i.authority_ceiling->>'$.executionBinding.bindingId',i.authority_ceiling->>'$.peerAccess.grantId'
      FROM session_aliases a JOIN host_owners o ON o.owner_id=a.source_id AND o.tenant_id=a.tenant_id
      JOIN kee_subjects k ON k.owner_id=o.owner_id
      JOIN session_inputs i ON i.session_id=a.session_id AND i.tenant_id=o.tenant_id AND NEW.idempotency_key='session-input:'||i.id
      WHERE NEW.session_id=a.session_id AND a.source_kind='personal-companion' AND NEW.tenant_id=o.tenant_id
      AND NEW.input->>'$.principal.subject.kind'='user' AND NEW.input->>'$.principal.subject.id'=o.owner_user_id
      AND i.authority_ceiling->>'$.executionBinding.principal.subject.id'=o.owner_user_id
      AND i.authority_ceiling->>'$.executionBinding.agent' IS NULL AND i.authority_ceiling->>'$.executionBinding.bindingId' IS NOT NULL
      AND ((i.actor_type='human' AND i.actor_id=o.owner_user_id) OR (i.actor_type='service' AND i.actor_id=a.session_id
        AND i.authority_ceiling->>'$.trigger'='companion-greeting' AND i.authority_ceiling->>'$.onBehalfOf.userId'=o.owner_user_id))
      AND NOT EXISTS(SELECT 1 FROM kee_home_sources h WHERE h.owner_id=o.owner_id);
    END;`
      }
    ]);
  // Kee does not inherit the retired companion's greeting. Only runs the owner
  // actually started on their own input bind Kee's signature.
  await db.migrate('kee-conversation-authority', 2, [
    {
      script: true,
      sql: `DELETE FROM kee_conversation_authorities WHERE input_id IN (
      SELECT i.id FROM session_inputs i WHERE i.actor_type='service'
      AND i.authority_ceiling->>'$.trigger'='companion-greeting');
    DROP TRIGGER kee_bind_conversation_run;
    CREATE TRIGGER kee_bind_conversation_run AFTER INSERT ON agent_runs
      WHEN NEW.run_role='root' AND NEW.authority='personal-local' AND NEW.composition_publication_id IS NULL BEGIN
      INSERT INTO kee_conversation_authorities
      SELECT NEW.id,k.id,o.owner_id,i.id,o.owner_user_id,i.authority_ceiling->>'$.executionBinding.bindingId',i.authority_ceiling->>'$.peerAccess.grantId'
      FROM session_aliases a JOIN host_owners o ON o.owner_id=a.source_id AND o.tenant_id=a.tenant_id
      JOIN kee_subjects k ON k.owner_id=o.owner_id
      JOIN session_inputs i ON i.session_id=a.session_id AND i.tenant_id=o.tenant_id AND NEW.idempotency_key='session-input:'||i.id
      WHERE NEW.session_id=a.session_id AND a.source_kind='personal-companion' AND NEW.tenant_id=o.tenant_id
      AND NEW.input->>'$.principal.subject.kind'='user' AND NEW.input->>'$.principal.subject.id'=o.owner_user_id
      AND i.authority_ceiling->>'$.executionBinding.principal.subject.id'=o.owner_user_id
      AND i.actor_type='human' AND i.actor_id=o.owner_user_id
      AND i.authority_ceiling->>'$.executionBinding.agent' IS NULL AND i.authority_ceiling->>'$.executionBinding.bindingId' IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM kee_home_sources h WHERE h.owner_id=o.owner_id);
    END;`
    }
  ]);
}

export async function keeConversationActivity(
  db: SessionSqliteDatabase,
  actor: LocalActor,
  sessionId?: string
): Promise<KeeRuntimeActivity[]> {
  const { rows } = await db.query(
    `SELECT e.event_id,e.session_id,e.type,e.occurred_at,e.payload->>'kind' AS kind,
      e.payload->>'tool' AS tool,e.payload->>'status' AS status,r.id AS run_id,p.subject_id,p.binding,p.input_id,p.represented_user,p.peer_grant
    FROM session_aliases a JOIN sessions s ON s.id=a.session_id AND s.tenant_id=a.tenant_id AND s.lifecycle<>'tombstoned'
    JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human'
      AND m.principal_id=? AND m.status='active' AND m.role='owner'
    JOIN session_events e ON e.session_id=s.id JOIN agent_runs r ON r.id=e.payload->>'runId' AND r.session_id=s.id AND r.tenant_id=s.tenant_id
    LEFT JOIN kee_conversation_authorities p ON p.run_id=r.id AND p.owner_id=a.source_id
    WHERE a.tenant_id=? AND a.source_kind='personal-companion' AND a.source_id=? AND r.run_role='root' AND r.composition_publication_id IS NULL
      AND (e.type IN ('context.snapshot','agent.message.committed','decision.recorded') OR (e.type='call.updated' AND e.payload->>'status' NOT IN ('running','pending')))
      ${sessionId ? 'AND s.id=?' : ''} ORDER BY e.occurred_at DESC,e.seq DESC`,
    [actor.userId, actor.tenantId, actor.ownerId, ...(sessionId ? [sessionId] : [])]
  );
  return rows.map((r) => ({
    id: String(r.event_id),
    sessionId: String(r.session_id),
    runId: String(r.run_id),
    time: new Date(Number(r.occurred_at)).toISOString(),
    action:
      r.type === 'context.snapshot'
        ? '读取对话上下文'
        : r.type === 'agent.message.committed'
          ? '交付对话答复'
          : r.type === 'decision.recorded'
            ? '作出运行决定'
            : r.kind === 'model'
              ? '调用模型'
              : String(r.tool ?? '调用工具'),
    status: r.status == null ? null : String(r.status),
    authority: r.subject_id
      ? {
          subjectId: String(r.subject_id),
          representedUserId: String(r.represented_user),
          bindingId: String(r.binding),
          inputId: String(r.input_id),
          peerGrant: r.peer_grant ? String(r.peer_grant) : null
        }
      : null
  }));
}
