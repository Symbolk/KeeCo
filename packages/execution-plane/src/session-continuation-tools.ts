import type { Pool } from 'pg';
import { readResourceIdentity } from '@keeco/identity';
import { readPersonalCompanion } from '@keeco/plugins/builtin/sessions';

/** Read-only recommendations. Opening one fills a draft; it never sends a message. */
export function createSessionContinuationTools(pool: Pool) {
  return async (input: {
    actor: { tenantId: string; userId: string };
    sessionId: string;
    query: string;
    summary: string;
  }) => {
    if (!(await readPersonalCompanion(pool, input.actor, input.sessionId)))
      throw new Error('companion_context_required');
    const identity = await readResourceIdentity(pool, {
      user: { id: input.actor.userId, tenantId: input.actor.tenantId }
    });
    if (!identity) throw new Error('session_access_denied');
    const subjects = identity.members.map((member) => ({
      tenantId: member.tenant_id,
      userId: member.id
    }));
    // Titles only: do not bypass per-message audience/history grants by searching bodies.
    const result = await pool.query<{ id: string; title: string; shared: boolean }>(
      `SELECT DISTINCT s.id,s.title,s.updated_at,
         EXISTS(SELECT 1 FROM session_memberships other WHERE other.session_id=s.id
           AND other.status='active' AND other.principal_id<>m.principal_id) AS shared
       FROM sessions s JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id
       JOIN jsonb_to_recordset($1::jsonb) AS subject("tenantId" text,"userId" text)
         ON subject."tenantId"=m.tenant_id AND subject."userId"=m.principal_id
       WHERE m.principal_type='human' AND m.status='active' AND m.role IN ('owner','editor')
         AND s.lifecycle='open' AND s.id<>$2
         AND strpos(lower(s.title),lower($3))>0
         AND NOT EXISTS(SELECT 1 FROM session_aliases a WHERE a.session_id=s.id
           AND a.source_kind='personal-companion')
       ORDER BY s.updated_at DESC,s.id LIMIT 5`,
      [JSON.stringify(subjects), input.sessionId, input.query]
    );
    const fragment = '#continue=' + encodeURIComponent(input.summary);
    return {
      newSession: { href: '/session' + fragment },
      existingSessions: result.rows.map(({ id, title, shared }) => ({
        sessionId: id,
        title,
        shared,
        // Shared destinations require the user to choose what to share there.
        href: '/session/' + encodeURIComponent(id) + (shared ? '' : fragment)
      })),
      note: '推荐只放在当前回复的自然表达中，使用返回的链接；用户选择后才打开草稿，不创建或发送消息。只推荐确实相关的会话，不必列出所有结果。共享会话不会带入摘要。'
    };
  };
}
