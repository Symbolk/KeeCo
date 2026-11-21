import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import type { SqliteDriverPort } from '@keeco/storage/driver';
import { applyDomainMigrations } from '@keeco/storage/driver';
import type { AgendaEvent, AgendaSource } from '@keeco/contracts';
import {
  agendaWriteConflict,
  assertAgendaWriteIdentity,
  type AgendaStore,
  type AgendaSeriesWrite
} from './store.js';

import type { AgendaRow } from './recurrence.js';

export async function createSqliteAgendaStore(db: SqliteDriverPort): Promise<AgendaStore> {
  await applyDomainMigrations(db, 'meeting-agenda', [
    {
      version: 1,
      statements: [
        {
          sql: `CREATE TABLE meeting_agenda_sources (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES identity_accounts(id), body TEXT NOT NULL,
      UNIQUE(account_id,id))`
        },
        {
          sql: `CREATE TABLE meeting_agenda_events (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, source_id TEXT NOT NULL,
      external_id TEXT NOT NULL, body TEXT NOT NULL,
      FOREIGN KEY(account_id,source_id) REFERENCES meeting_agenda_sources(account_id,id),
      UNIQUE(account_id,source_id,external_id))`
        },
        { sql: 'CREATE INDEX meeting_agenda_events_account ON meeting_agenda_events(account_id)' }
      ]
    },
    {
      version: 2,
      statements: [
        {
          sql: `CREATE TABLE meeting_agenda_projects (
    account_id TEXT PRIMARY KEY REFERENCES identity_accounts(id), project_id TEXT NOT NULL UNIQUE)`
        }
      ]
    }
  ]);
  await migrateLocalOwnerTables(db, 'meeting_agenda', [
    { table: 'meeting_agenda_sources', legacyColumn: 'account_id', ownerColumn: 'owner_id' },
    { table: 'meeting_agenda_events', legacyColumn: 'account_id', ownerColumn: 'owner_id' },
    { table: 'meeting_agenda_projects', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
  ]);
  async function writeObserved(ownerId: string, source: AgendaSource, writes: AgendaSeriesWrite[]) {
    for (const { event, previous } of writes)
      assertAgendaWriteIdentity(event, { source, event: previous });
    try {
      await db.transaction([
        {
          sql: 'SELECT id FROM meeting_agenda_sources WHERE owner_id=? AND id=? AND body=?',
          params: [ownerId, source.id, JSON.stringify(source)],
          expectRows: 1
        },
        ...writes.map(({ event, previous }) =>
          previous
            ? {
                sql: 'UPDATE meeting_agenda_events SET body=? WHERE owner_id=? AND id=? AND source_id=? AND external_id=? AND body=? RETURNING id',
                params: [
                  JSON.stringify(event),
                  ownerId,
                  event.id,
                  event.sourceId,
                  event.externalId,
                  JSON.stringify(previous)
                ],
                expectRows: 1
              }
            : {
                sql: 'INSERT INTO meeting_agenda_events(id,owner_id,source_id,external_id,body) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id',
                params: [
                  event.id,
                  ownerId,
                  event.sourceId,
                  event.externalId,
                  JSON.stringify(event)
                ],
                expectRows: 1
              }
        )
      ]);
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'sqlite_compare_and_swap_failed'
      )
        throw agendaWriteConflict();
      throw error;
    }
  }
  return {
    async health() {
      for (const table of [
        'meeting_agenda_sources',
        'meeting_agenda_events',
        'meeting_agenda_projects'
      ])
        await db.query(`SELECT 1 FROM ${table} LIMIT 0`);
    },
    coordinate: (ownerId, action) => db.coordinate(`meeting-agenda:${ownerId}`, action),
    async projectId(ownerId) {
      const row = (
        await db.query('SELECT project_id FROM meeting_agenda_projects WHERE owner_id=?', [ownerId])
      ).rows[0];
      return row ? String(row['project_id']) : null;
    },
    async saveProjectId(ownerId, projectId) {
      await db.query(
        'INSERT INTO meeting_agenda_projects(owner_id,project_id) VALUES(?,?) ON CONFLICT(owner_id) DO NOTHING',
        [ownerId, projectId]
      );
    },
    async sources(ownerId) {
      return (
        await db.query('SELECT body FROM meeting_agenda_sources WHERE owner_id=? ORDER BY id', [
          ownerId
        ])
      ).rows.map((row) => JSON.parse(String(row['body'])) as AgendaSource);
    },
    async saveSource(ownerId, source) {
      const saved = await db.query(
        `INSERT INTO meeting_agenda_sources(id,owner_id,body) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE owner_id=excluded.owner_id RETURNING id`,
        [source.id, ownerId, JSON.stringify(source)]
      );
      if (saved.rows.length !== 1) throw agendaWriteConflict();
    },
    async personalEventPair(ownerId, ids) {
      const { rows } = await db.query(
        `SELECT e.body AS event,s.body AS source FROM meeting_agenda_events e JOIN meeting_agenda_sources s
           ON s.owner_id=e.owner_id AND s.id=e.source_id WHERE e.owner_id=? AND e.id IN (?,?)
           AND json_extract(s.body,'$.provider')='keeco'`,
        [ownerId, ...ids]
      );
      const sources = new Map<string, AgendaSource>();
      const events = rows.map((row) => {
        const source = JSON.parse(String(row.source)) as AgendaSource;
        sources.set(source.id, source);
        return JSON.parse(String(row.event)) as AgendaEvent;
      });
      return { events, sources: [...sources.values()] };
    },
    async events(ownerId) {
      return (
        await db.query('SELECT body FROM meeting_agenda_events WHERE owner_id=? ORDER BY id', [
          ownerId
        ])
      ).rows.map((row) => JSON.parse(String(row['body'])) as AgendaRow);
    },
    saveSeriesEvents: writeObserved,
    async saveEvent(ownerId, event, observed) {
      if (observed) {
        await writeObserved(ownerId, observed.source, [{ event, previous: observed.event }]);
        return;
      }
      const saved = await db.query(
        `INSERT INTO meeting_agenda_events(id,owner_id,source_id,external_id,body) VALUES(?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body
        WHERE owner_id=excluded.owner_id AND source_id=excluded.source_id AND external_id=excluded.external_id RETURNING id`,
        [event.id, ownerId, event.sourceId, event.externalId, JSON.stringify(event)]
      );
      if (saved.rows.length !== 1) throw agendaWriteConflict();
    }
  };
}
