import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'binds the trusted authority before checkout and preserves PostgreSQL startup options',
  async () => {
    const base = (await loadConfig('.local/test-database.yaml')).database!;
    const schema = 'scope_' + randomBytes(8).toString('hex');
    const archive = schema + '_history';
    const authority = 'review:' + schema;
    const plain = new URL(base.connectionString);
    plain.searchParams.delete('options');
    const timeoutOnly = new URL(plain);
    timeoutOnly.searchParams.set('options', '-c transaction_timeout=30s');
    const conflicting = new URL(plain);
    conflicting.searchParams.set('options', '-c search_path=public -c transaction_timeout=30s');
    const configured = new URL(plain);
    configured.searchParams.set(
      'options',
      `-c search_path=${schema},${archive} -c transaction_timeout=30s -c keeco.execution_scope=dsn-value`
    );
    for (const [connection, expectedPath] of [
      [plain, schema],
      [timeoutOnly, schema],
      [conflicting, schema],
      [configured, `${schema},${archive}`]
    ] as const) {
      const pool = createPool(
        { ...base, connectionString: connection.toString(), schema, maxConnections: 2 },
        () => {},
        authority
      );
      try {
        // Hold two physical clients at once so each has to initialize its scope.
        const first = await pool.connect();
        try {
          const second = await pool.connect();
          try {
            for (const client of [first, second]) {
              const { rows } = await client.query(
                `SELECT current_setting('search_path') AS path,
                        current_setting('keeco.execution_scope') AS authority,
                        current_setting('transaction_timeout') AS timeout`
              );
              expect(rows[0]).toMatchObject({ path: expectedPath, authority });
              if (connection !== plain) expect(rows[0].timeout).toBe('30s');
            }
          } finally {
            second.release();
          }
        } finally {
          first.release();
        }
      } finally {
        await pool.end();
      }
    }
  }
);
