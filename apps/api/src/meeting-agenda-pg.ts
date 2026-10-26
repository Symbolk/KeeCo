import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { pgExecutor } from '@keeco/storage';
import type { Context, Plugin } from '@keeco/cordis';
import { PgProjects, type SessionStore } from '@keeco/plugins/builtin/sessions';
import {
  createAgendaMeetingPort,
  createMeetingAgendaPlugin,
  createPgAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';
import { mountMeetingAgenda } from './meeting-agenda.js';

/** Online hosts compose the same agenda service with account-owned PostgreSQL data. */
export async function mountPgMeetingAgenda(options: {
  app: FastifyInstance;
  pool: Pool;
  context: Context;
  sessions: SessionStore;
  mount: (entry: { name: string; plugin: Plugin.Object }) => Promise<unknown>;
  workspaceId: string;
}) {
  const { app, pool, context, sessions, workspaceId } = options;
  const actor = async (accountId: string) => {
    const row = (
      await pgExecutor(pool).query<{ id: string; tenant_id: string }>(
        "SELECT u.id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1 AND a.status='active' AND u.status='active'",
        [accountId]
      )
    ).rows[0];
    return row ? { accountId, userId: row.id, tenantId: row.tenant_id } : null;
  };
  await options.mount({
    name: '@keeco/plugins/builtin/meeting-agenda',
    plugin: createMeetingAgendaPlugin({
      store: createPgAgendaStore(pool),
      validateAccount: async (accountId) => {
        if (!(await actor(accountId)))
          throw Object.assign(new Error('账号已失效。'), { statusCode: 403 });
      },
      meeting: createAgendaMeetingPort({
        projects: new PgProjects(pool),
        sessions,
        actor,
        workspaceId
      })
    })
  });
  mountMeetingAgenda(
    app,
    () => context.meetingAgenda,
    (request) => request.sessionPrincipal?.accountId
  );
}
