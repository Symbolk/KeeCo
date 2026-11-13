import { readSqliteRuntimeEvents } from './sqlite-runtime-events.js';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import { RUNTIME_SESSION_SCHEMA } from './runtime-session-schema.js';
import { uncommittedSessionSuffix } from './session-append-replay.js';
import type { Context, Plugin } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import type {
  SqliteDriverPort,
  SqliteDriverStatement as SqliteStatement
} from '@keeco/storage/driver';
type SqliteDatabase = SqliteDriverPort;
import {
  SessionPersistence,
  SessionAlreadyExistsError,
  SessionAlreadyOwnedError,
  SessionHandleClosedError,
  SessionOwnershipLostError,
  SessionPersistenceNotFoundError,
  SessionReadOnlyError,
  SessionPersistenceRevision,
  SessionLogOffset,
  assertContiguous,
  assertStoredId,
  assertVersion,
  materializeCreateHeader,
  materializeAppendBatch,
  validateStoredEvents,
  type SessionId,
  type SessionHeader,
  type SessionEvent,
  type SessionHandle,
  type SessionAccess,
  type SessionPersistenceCreateOptions,
  type SessionPersistenceSnapshot,
  type Session
} from '@keeco/harness/runtime/session';

const initialized = new WeakSet<SqliteDatabase>();
/** Desktop-lite's existing Harness persistence port. The file owner is the only
 * SQL writer; execution subprocesses never open this file directly. */
export class SqliteSessionPersistence extends SessionPersistence {
  drain: ((id: SessionId) => Promise<void>) | undefined;
  activeWriteHandle(id: SessionId): SessionHandle | undefined {
    return [...this.handles].find((handle) => handle.id === id && handle.access === 'write');
  }
  private readonly handles = new Set<SessionHandle>();
  constructor(
    ctx: Context,
    readonly database: SqliteDatabase
  ) {
    super(ctx);
    const drain = async () => {
      const results = await Promise.allSettled([...this.handles].map((handle) => handle.close()));
      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length)
        throw new AggregateError(
          failures.map((r) => r.reason),
          'sqlite_session_close_failed'
        );
    };
    const unregister = database.beforeClose(drain);
    ctx.effect(
      () => async () => {
        await drain();
        unregister();
      },
      'sqlite-session-persistence'
    );
  }
  async initialize(): Promise<void> {
    await this.database.coordinate('runtime-sessions:initialize', async () => {
      const sql = RUNTIME_SESSION_SCHEMA;
      await this.database.migrate('runtime-sessions', 1, [{ sql, script: true }]);
      if (!initialized.has(this.database)) {
        // Only a new exclusive file owner can get here. A previous process can
        // no longer issue SQL, so its stale handle fences may be retired safely.
        await this.database.transaction([
          { sql: 'DELETE FROM runtime_sessions WHERE materialized=0' },
          { sql: 'UPDATE runtime_sessions SET writer=NULL' }
        ]);
        initialized.add(this.database);
      }
    });
  }
  override async create(
    header: SessionHeader,
    options?: SessionPersistenceCreateOptions
  ): Promise<SessionHandle> {
    options?.signal?.throwIfAborted();
    const meta = materializeCreateHeader(header);
    assertStoredId(meta.id, meta);
    assertVersion(meta);
    const inherited = options?.inheritedEventCount ?? SessionLogOffset(0);
    if (
      (!meta.isSeeded && inherited !== 0) ||
      (meta.isSeeded && options?.inheritedEventCount === undefined)
    )
      throw Error('session_inherited_count_invalid');
    const fence = newEntityId();
    const result = await this.database.query(
      'INSERT INTO runtime_sessions(id,header,inherited,writer) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
      [meta.id, JSON.stringify(meta), inherited, fence]
    );
    if (!result.rows.length) throw new SessionAlreadyExistsError(meta.id);
    return this.handle(meta.id, meta, inherited, 'write', fence);
  }
  override async open(
    id: SessionId,
    access: SessionAccess,
    options?: { signal?: AbortSignal }
  ): Promise<SessionHandle> {
    options?.signal?.throwIfAborted();
    return this.database.coordinate(`runtime-session:${id}`, async () => {
      const row = (
        await this.database.query('SELECT header,inherited FROM runtime_sessions WHERE id=?', [id])
      ).rows[0];
      if (!row) throw new SessionPersistenceNotFoundError(id);
      const header = JSON.parse(String(row['header'])) as SessionHeader;
      assertStoredId(id, header);
      assertVersion(header);
      const fence = access === 'write' ? newEntityId() : '';
      if (
        access === 'write' &&
        !(
          await this.database.query(
            'UPDATE runtime_sessions SET writer=? WHERE id=? AND writer IS NULL RETURNING id',
            [fence, id]
          )
        ).rows.length
      )
        throw new SessionAlreadyOwnedError(id);
      return this.handle(id, header, SessionLogOffset(Number(row['inherited'])), access, fence);
    });
  }
  private handle(
    id: SessionId,
    header: SessionHeader,
    inheritedEventCount: SessionLogOffset,
    access: SessionAccess,
    fence: string
  ): SessionHandle {
    let closed = false;
    const db = this.database;
    const check = (operation: string, write = false) => {
      if (closed) throw new SessionHandleClosedError(id, operation);
      if (write && access !== 'write') throw new SessionReadOnlyError(id, operation);
    };
    const guarded = async (statements: SqliteStatement[]) => {
      try {
        await db.transaction([
          {
            sql: 'SELECT id FROM runtime_sessions WHERE id=? AND writer=?',
            params: [id, fence],
            expectRows: 1
          },
          ...statements
        ]);
      } catch (error) {
        if (error instanceof Error && error.message === 'sqlite_compare_and_swap_failed')
          throw new SessionOwnershipLostError(id);
        throw error;
      }
    };
    const handle: SessionHandle = {
      id,
      header,
      inheritedEventCount,
      access,
      read: async (offset = 0, length = 10_000, options) => {
        check('read');
        options?.signal?.throwIfAborted();
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          length > 10_000
        )
          throw Error('session_read_budget_exceeded');
        const snapshot = (
          await db.query('SELECT event_count FROM runtime_sessions WHERE id=?', [id])
        ).rows[0];
        const rows = await readSqliteRuntimeEvents(
          db,
          id,
          offset,
          Math.min(offset + length, Number(snapshot?.['event_count'] ?? 0))
        );
        const events = validateStoredEvents(
          header,
          rows.map((r) => JSON.parse(String(r['event'])) as SessionEvent)
        );
        assertContiguous(id, events, offset);
        return { events, eventState: 'detached' };
      },
      append: async (events, options) => {
        check('append', true);
        options?.signal?.throwIfAborted();
        const batch = materializeAppendBatch(events);
        await db.coordinate(`runtime-session:${id}`, async () => {
          const row = (await db.query('SELECT event_count FROM runtime_sessions WHERE id=?', [id]))
            .rows[0];
          if (!row) throw new SessionOwnershipLostError(id);
          const count = Number(row['event_count']);
          const stored =
            batch.length && Number(batch[0]!.seq) < count
              ? (
                  await readSqliteRuntimeEvents(
                    db,
                    id,
                    Number(batch[0]!.seq),
                    Math.min(count, Number(batch.at(-1)!.seq) + 1)
                  )
                ).map((row) => JSON.parse(row.event) as SessionEvent)
              : [];
          const suffix = uncommittedSessionSuffix(id, batch, count, stored);
          validateStoredEvents(header, [...batch]);
          await guarded([
            ...suffix.map((event) => ({
              sql: 'INSERT INTO runtime_session_events(session_id,seq,event) VALUES(?,?,?)',
              params: [id, event.seq, JSON.stringify(event)]
            })),
            {
              sql: 'UPDATE runtime_sessions SET event_count=?,materialized=1 WHERE id=?',
              params: [count + suffix.length, id]
            }
          ]);
        });
      },
      flush: async (options) => {
        check('flush', true);
        options?.signal?.throwIfAborted();
        await this.drain?.(id);
        await guarded([
          { sql: 'UPDATE runtime_sessions SET materialized=1 WHERE id=?', params: [id] }
        ]);
      },
      readCheckpoint: async () => {
        check('readCheckpoint');
        const row = (
          await db.query(
            'SELECT checkpoint_seq,checkpoint_data,checkpoint_digest FROM runtime_sessions WHERE id=? AND checkpoint_seq<=event_count',
            [id]
          )
        ).rows[0];
        const data = row?.['checkpoint_data'];
        if (!(data instanceof Uint8Array) || sha256BytesHex(data) !== row?.['checkpoint_digest'])
          return null;
        return { seq: Number(row['checkpoint_seq']), data };
      },
      writeCheckpoint: async ({ seq, data }) => {
        check('writeCheckpoint', true);
        if (!Number.isSafeInteger(seq) || seq < 0) throw Error('checkpoint_cursor_invalid');
        await guarded([
          {
            sql: 'UPDATE runtime_sessions SET checkpoint_seq=?,checkpoint_data=?,checkpoint_digest=? WHERE id=? AND event_count>=? AND (checkpoint_seq IS NULL OR checkpoint_seq<=?) RETURNING id',
            params: [seq, data, sha256BytesHex(data), id, seq, seq],
            expectRows: 1
          }
        ]);
      },
      close: async () => {
        if (closed) return;
        if (access === 'write') await this.drain?.(id);
        if (access === 'write')
          await db.transaction([
            {
              sql: 'DELETE FROM runtime_sessions WHERE id=? AND writer=? AND materialized=0',
              params: [id, fence]
            },
            {
              sql: 'UPDATE runtime_sessions SET writer=NULL WHERE id=? AND writer=?',
              params: [id, fence]
            }
          ]);
        closed = true;
        this.handles.delete(handle);
      },
      [Symbol.asyncDispose]: async () => {
        await handle.close();
      }
    };
    this.handles.add(handle);
    return handle;
  }
  override async flush(): Promise<void> {
    const results = await Promise.allSettled(
      [...this.handles].filter((h) => h.access === 'write').map((h) => h.flush())
    );
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length)
      throw new AggregateError(
        failed.map((r) => r.reason),
        'sqlite_session_flush_failed'
      );
  }
  override async stat(
    id: SessionId,
    options?: { signal?: AbortSignal }
  ): Promise<SessionPersistenceSnapshot | undefined> {
    options?.signal?.throwIfAborted();
    const row = (
      await this.database.query(
        'SELECT header,event_count FROM runtime_sessions WHERE id=? AND materialized=1',
        [id]
      )
    ).rows[0];
    return row
      ? {
          header: JSON.parse(String(row['header'])) as SessionHeader,
          revision: SessionPersistenceRevision(String(row['event_count'])),
          eventCount: Number(row['event_count'])
        }
      : undefined;
  }
  override async list(options?: {
    signal?: AbortSignal;
  }): Promise<readonly SessionPersistenceSnapshot[]> {
    options?.signal?.throwIfAborted();
    const rows = (
      await this.database.query(
        'SELECT header,event_count FROM runtime_sessions WHERE materialized=1 ORDER BY id LIMIT 10001'
      )
    ).rows;
    return rows.map((row) => ({
      header: JSON.parse(String(row['header'])) as SessionHeader,
      revision: SessionPersistenceRevision(String(row['event_count'])),
      eventCount: Number(row['event_count'])
    }));
  }
}

/** Existing Cordis persistence service; no parallel runtime or in-memory fallback. */
export function createSqliteSessionPersistencePlugin(database: SqliteDatabase): Plugin {
  return {
    name: 'keeco-sqlite-session-persistence',
    async apply(ctx) {
      const backend = new SqliteSessionPersistence(ctx, database);
      await backend.initialize();
      const pending = new Map<SessionId, SessionEvent[]>();
      backend.drain = (id) =>
        database.coordinate('runtime-buffer:' + id, async () => {
          const batch = pending.get(id);
          const handle = backend.activeWriteHandle(id);
          if (!batch?.length || !handle) return;
          await handle.append([...batch]);
          const remaining = (pending.get(id) ?? []).slice(batch.length);
          if (remaining.length) pending.set(id, remaining);
          else pending.delete(id);
        });
      ctx.on('session/event', (session: Session, event: SessionEvent) => {
        if (!backend.activeWriteHandle(session.id)) return;
        pending.set(session.id, [...(pending.get(session.id) ?? []), event]);
      });
      ctx.on('session/flush', async (session: Session) => {
        await backend.activeWriteHandle(session.id)?.flush();
      });
    }
  };
}
