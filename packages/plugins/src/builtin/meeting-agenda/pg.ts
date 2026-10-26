import { pgExecutor, pgCoordinatedTransaction } from '@keeco/storage';
import type { Pool } from 'pg';
import type { AgendaEvent, AgendaSource } from '@keeco/contracts';
import type { AgendaStore } from './store.js';

/** Same agenda owner; PostgreSQL serializes each account across server processes. */
export function createPgAgendaStore(pool: Pool): AgendaStore {
  const db = () => pgExecutor(pool);
  return {
    coordinate: (accountId, action) =>
      pgCoordinatedTransaction(pool, `meeting-agenda:${accountId}`, action),
    async projectId(accountId) {
      return (
        (
          await db().query<{ project_id: string }>(
            'SELECT project_id FROM meeting_agenda_projects WHERE account_id=$1',
            [accountId]
          )
        ).rows[0]?.project_id ?? null
      );
    },
    async saveProjectId(accountId, projectId) {
      await db().query(
        'INSERT INTO meeting_agenda_projects(account_id,project_id) VALUES($1,$2) ON CONFLICT(account_id) DO NOTHING',
        [accountId, projectId]
      );
    },
    async sources(accountId) {
      return (
        await db().query<{ body: AgendaSource }>(
          'SELECT body FROM meeting_agenda_sources WHERE account_id=$1 ORDER BY id',
          [accountId]
        )
      ).rows.map((row) => row.body);
    },
    async saveSource(accountId, source) {
      await db().query(
        `INSERT INTO meeting_agenda_sources(id,account_id,body) VALUES($1,$2,$3::jsonb)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE meeting_agenda_sources.account_id=excluded.account_id`,
        [source.id, accountId, JSON.stringify(source)]
      );
    },
    async events(accountId) {
      return (
        await db().query<{ body: AgendaEvent }>(
          'SELECT body FROM meeting_agenda_events WHERE account_id=$1 ORDER BY id',
          [accountId]
        )
      ).rows.map((row) => row.body);
    },
    async saveEvent(accountId, event) {
      await db().query(
        `INSERT INTO meeting_agenda_events(id,account_id,source_id,external_id,body) VALUES($1,$2,$3,$4,$5::jsonb)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE meeting_agenda_events.account_id=excluded.account_id AND meeting_agenda_events.source_id=excluded.source_id AND meeting_agenda_events.external_id=excluded.external_id`,
        [event.id, accountId, event.sourceId, event.externalId, JSON.stringify(event)]
      );
    }
  };
}
