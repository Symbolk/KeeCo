import type { SqliteDatabase } from '@keeco/storage/local';
import { applyDomainMigrations } from '@keeco/storage/driver';
import type { AgendaEvent, AgendaSource } from '@keeco/contracts';
import type { AgendaStore } from './store.js';

export async function createSqliteAgendaStore(db: SqliteDatabase): Promise<AgendaStore> {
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
  return {
    coordinate: (accountId, action) => db.coordinate(`meeting-agenda:${accountId}`, action),
    async projectId(accountId) {
      const row = (
        await db.query('SELECT project_id FROM meeting_agenda_projects WHERE account_id=?', [
          accountId
        ])
      ).rows[0];
      return row ? String(row['project_id']) : null;
    },
    async saveProjectId(accountId, projectId) {
      await db.query(
        'INSERT INTO meeting_agenda_projects(account_id,project_id) VALUES(?,?) ON CONFLICT(account_id) DO NOTHING',
        [accountId, projectId]
      );
    },
    async sources(accountId) {
      return (
        await db.query('SELECT body FROM meeting_agenda_sources WHERE account_id=? ORDER BY id', [
          accountId
        ])
      ).rows.map((row) => JSON.parse(String(row['body'])) as AgendaSource);
    },
    async saveSource(accountId, source) {
      await db.query(
        `INSERT INTO meeting_agenda_sources(id,account_id,body) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE account_id=excluded.account_id`,
        [source.id, accountId, JSON.stringify(source)]
      );
    },
    async events(accountId) {
      return (
        await db.query('SELECT body FROM meeting_agenda_events WHERE account_id=? ORDER BY id', [
          accountId
        ])
      ).rows.map((row) => JSON.parse(String(row['body'])) as AgendaEvent);
    },
    async saveEvent(accountId, event) {
      await db.query(
        `INSERT INTO meeting_agenda_events(id,account_id,source_id,external_id,body) VALUES(?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body
        WHERE account_id=excluded.account_id AND source_id=excluded.source_id AND external_id=excluded.external_id`,
        [event.id, accountId, event.sourceId, event.externalId, JSON.stringify(event)]
      );
    }
  };
}
