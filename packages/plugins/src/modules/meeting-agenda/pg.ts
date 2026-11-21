import { pgExecutor, pgCoordinatedTransaction, pgTransaction } from '@keeco/storage';
import type { Pool } from 'pg';
import type { AgendaEvent, AgendaSource } from '@keeco/contracts';
import { agendaWriteConflict, assertAgendaWriteIdentity, type AgendaStore } from './store.js';

/** Same agenda owner; PostgreSQL serializes each account across server processes. */
export function createPgAgendaStore(pool: Pool): AgendaStore {
  const db = () => pgExecutor(pool);
  return {
    async health() {
      for (const table of [
        'meeting_agenda_sources',
        'meeting_agenda_events',
        'meeting_agenda_projects'
      ])
        await db().query(`SELECT 1 FROM ${table} LIMIT 0`);
    },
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
      const saved = await db().query(
        `INSERT INTO meeting_agenda_sources(id,account_id,body) VALUES($1,$2,$3::jsonb)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE meeting_agenda_sources.account_id=excluded.account_id RETURNING id`,
        [source.id, accountId, JSON.stringify(source)]
      );
      if (saved.rowCount !== 1) throw agendaWriteConflict();
    },
    async events(accountId) {
      return (
        await db().query<{ body: AgendaEvent }>(
          'SELECT body FROM meeting_agenda_events WHERE account_id=$1 ORDER BY id',
          [accountId]
        )
      ).rows.map((row) => row.body);
    },
    async saveEvent(accountId, event, observed) {
      if (observed) {
        assertAgendaWriteIdentity(event, observed);
        // Reuse the original transaction/reader, including any outer permission
        // predicates. Source row locking survives through the event commit.
        await pgTransaction(pool, async (client) => {
          const source = await client.query(
            'SELECT id FROM meeting_agenda_sources WHERE account_id=$1 AND id=$2 AND body=$3::jsonb FOR UPDATE',
            [accountId, event.sourceId, JSON.stringify(observed.source)]
          );
          if (source.rowCount !== 1) throw agendaWriteConflict();
          const saved = observed.event
            ? await client.query(
                'UPDATE meeting_agenda_events SET body=$1::jsonb WHERE account_id=$2 AND id=$3 AND source_id=$4 AND external_id=$5 AND body=$6::jsonb RETURNING id',
                [
                  JSON.stringify(event),
                  accountId,
                  event.id,
                  event.sourceId,
                  event.externalId,
                  JSON.stringify(observed.event)
                ]
              )
            : await client.query(
                'INSERT INTO meeting_agenda_events(id,account_id,source_id,external_id,body) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING RETURNING id',
                [event.id, accountId, event.sourceId, event.externalId, JSON.stringify(event)]
              );
          if (saved.rowCount !== 1) throw agendaWriteConflict();
        });
        return;
      }
      const saved = await db().query(
        `INSERT INTO meeting_agenda_events(id,account_id,source_id,external_id,body) VALUES($1,$2,$3,$4,$5::jsonb)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE meeting_agenda_events.account_id=excluded.account_id AND meeting_agenda_events.source_id=excluded.source_id AND meeting_agenda_events.external_id=excluded.external_id RETURNING id`,
        [event.id, accountId, event.sourceId, event.externalId, JSON.stringify(event)]
      );
      if (saved.rowCount !== 1) throw agendaWriteConflict();
    }
  };
}
