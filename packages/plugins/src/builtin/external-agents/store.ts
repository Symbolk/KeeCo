import type { SqliteDatabase } from '@keeco/storage/local';

export type ExternalCallState =
  'prepared' | 'dispatched' | 'completed' | 'failed' | 'interrupted' | 'unknown';
export interface ExternalCall {
  id: string;
  accountId: string;
  sessionId: string;
  runId: string;
  callId: string;
  digest: string;
  binding: string;
  state: ExternalCallState;
  threadId: string | null;
  turnId: string | null;
  output: string | null;
}
export interface ExternalAgentStore {
  forProvider(
    provider: import('@keeco/contracts').ExternalAgentProvider
  ): ExternalAgentStore;
  coordinate<T>(key: string, work: () => Promise<T>): Promise<T>;
  forRun(runId: string): Promise<ExternalCall[]>;
  ownedTurns?(sessionId: string, threadId: string): Promise<string[]>;
  find(runId: string, callId: string): Promise<ExternalCall | null>;
  uncertain(accountId: string, sessionId: string): Promise<ExternalCall[]>;
  insert(call: ExternalCall): Promise<void>;
  update(
    id: string,
    change: Partial<Pick<ExternalCall, 'state' | 'threadId' | 'turnId' | 'output'>>
  ): Promise<void>;
  thread(accountId: string, sessionId: string, binding: string): Promise<string | null>;
  bindThread(
    accountId: string,
    sessionId: string,
    binding: string,
    threadId: string
  ): Promise<void>;
}

/** Protocol references only; business execution remains in the existing Run/Call ledger. */
export async function openExternalAgentStore(db: SqliteDatabase): Promise<ExternalAgentStore> {
  const version = Number(
    (
      await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
        'external-agent-connections'
      ])
    ).rows[0]?.version ?? 0
  );
  if (version < 2)
    await db.migrate('external-agent-connections', 1, [
      {
        sql: `CREATE TABLE external_agent_calls (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, session_id TEXT NOT NULL,
      run_id TEXT NOT NULL, call_id TEXT NOT NULL, digest TEXT NOT NULL,
      state TEXT NOT NULL, thread_id TEXT, turn_id TEXT, output TEXT,
      UNIQUE(run_id,call_id))`
      },
      {
        sql: `CREATE TABLE external_agent_threads (
      account_id TEXT NOT NULL, session_id TEXT NOT NULL, binding TEXT NOT NULL,
      thread_id TEXT NOT NULL, PRIMARY KEY(account_id,session_id,binding))`
      }
    ]);
  if (version < 3)
    await db.migrate('external-agent-connections', 2, [
      { sql: "ALTER TABLE external_agent_calls ADD COLUMN binding TEXT NOT NULL DEFAULT ''" }
    ]);
  await db.migrate('external-agent-connections', 3, [
    { sql: "ALTER TABLE external_agent_calls ADD COLUMN provider TEXT NOT NULL DEFAULT 'codex'" }
  ]);
  // No automatic retry after a host restart, including the send/ack crash window.
  await db.query(
    "UPDATE external_agent_calls SET state='unknown' WHERE state IN ('prepared','dispatched')",
    []
  );
  const decode = (row: Record<string, unknown>): ExternalCall => ({
    id: String(row.id),
    accountId: String(row.account_id),
    sessionId: String(row.session_id),
    runId: String(row.run_id),
    callId: String(row.call_id),
    digest: String(row.digest),
    binding: String(row.binding),
    state: row.state as ExternalCallState,
    threadId: row.thread_id === null ? null : String(row.thread_id),
    turnId: row.turn_id === null ? null : String(row.turn_id),
    output: row.output === null ? null : String(row.output)
  });
  const scope = (
    provider: import('@keeco/contracts').ExternalAgentProvider
  ): ExternalAgentStore => ({
    forProvider: scope,
    coordinate: (key, work) => db.coordinate(`external-agent:${provider}:${key}`, work),
    async ownedTurns(sessionId, threadId) {
      return (
        await db.query(
          'SELECT DISTINCT turn_id FROM external_agent_calls WHERE provider=? AND session_id=? AND thread_id=? AND turn_id IS NOT NULL',
          [provider, sessionId, threadId]
        )
      ).rows.map((row) => String(row.turn_id));
    },
    async forRun(runId) {
      return (
        await db.query('SELECT * FROM external_agent_calls WHERE run_id=? AND provider=?', [
          runId,
          provider
        ])
      ).rows.map(decode);
    },
    async find(runId, callId) {
      const row = (
        await db.query(
          'SELECT * FROM external_agent_calls WHERE run_id=? AND call_id=? AND provider=?',
          [runId, callId, provider]
        )
      ).rows[0];
      return row ? decode(row) : null;
    },
    async uncertain(accountId, sessionId) {
      return (
        await db.query(
          "SELECT * FROM external_agent_calls WHERE account_id=? AND session_id=? AND provider=? AND state IN ('prepared','dispatched','unknown')",
          [accountId, sessionId, provider]
        )
      ).rows.map(decode);
    },
    async insert(c) {
      await db.query('INSERT INTO external_agent_calls VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [
        c.id,
        c.accountId,
        c.sessionId,
        c.runId,
        c.callId,
        c.digest,
        c.state,
        c.threadId,
        c.turnId,
        c.output,
        c.binding,
        provider
      ]);
    },
    async update(id, change) {
      const fields = {
        state: 'state',
        threadId: 'thread_id',
        turnId: 'turn_id',
        output: 'output'
      } as const;
      const entries = Object.entries(fields).filter(([key]) => key in change);
      if (!entries.length) return;
      await db.query(
        `UPDATE external_agent_calls SET ${entries.map(([, column]) => `${column}=?`).join(',')} WHERE id=? AND provider=?`,
        [...entries.map(([key]) => change[key as keyof typeof fields] ?? null), id, provider]
      );
    },
    async thread(accountId, sessionId, binding) {
      const row = (
        await db.query(
          'SELECT thread_id FROM external_agent_threads WHERE account_id=? AND session_id=? AND binding=?',
          [accountId, sessionId, provider === 'codex' ? binding : `${provider}:${binding}`]
        )
      ).rows[0];
      return row ? String(row.thread_id) : null;
    },
    async bindThread(accountId, sessionId, binding, threadId) {
      await db.query(
        'INSERT INTO external_agent_threads VALUES(?,?,?,?) ON CONFLICT(account_id,session_id,binding) DO UPDATE SET thread_id=excluded.thread_id',
        [accountId, sessionId, provider === 'codex' ? binding : `${provider}:${binding}`, threadId]
      );
    }
  });
  return scope('codex');
}
