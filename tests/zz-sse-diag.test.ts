import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

const reservePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
  });

it('diag real-port SSE replay', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-sse-diag-'));
  const key = randomBytes(32);
  const port = await reservePort();
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: `http://127.0.0.1:${port}`,
      cookieName: 'diag_cookie'
    },
    personal: { dataRoot: join(root, 'data') },
    server: { port },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  const abort = new AbortController();
  try {
    host = await startPersonalLocal(config, {
      hostProfile: 'desktop' as const,
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'i',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'i', key }),
        historical: async () => null,
        close: async () => {}
      }
    });
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'diag' });
    const headers = {
      host: `127.0.0.1:${port}`,
      origin: `http://127.0.0.1:${port}`,
      cookie: `diag_cookie=${boot.token}`
    };
    const created = await host.app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      headers,
      payload: { commandKey: 'diag-baseline', title: '诊断基线会话' }
    });
    const sessionId = created.json().sessionId as string;
    const response = await fetch(
      `http://127.0.0.1:${port}/api/v1/sessions/${sessionId}/events?stream=1`,
      {
        headers: { ...headers, accept: 'text/event-stream' },
        signal: abort.signal
      }
    );
    let text = '';
    const stream = response.body!.getReader();
    const reading = (async () => {
      try {
        for (;;) {
          const next = await stream.read();
          if (next.done) break;
          text += new TextDecoder().decode(next.value);
        }
      } catch {
        /* canceled */
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    abort.abort();
    await reading;
    const jsonPage = await host.app.inject({
      url: `/api/v1/sessions/${sessionId}/events`,
      headers
    });
    const tables = await host.runtime.context.sqliteDatabase.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%event%' OR name LIKE '%session%')"
    );
    const eventTables = (tables.rows as { name: string }[]).map((r) => r.name);
    let dump = '';
    for (const table of eventTables) {
      try {
        const rows = await host.runtime.context.sqliteDatabase.query(
          `SELECT * FROM ${table} LIMIT 8`
        );
        dump += `TABLE ${table}: ${JSON.stringify(rows.rows).slice(0, 700)}
`;
      } catch (error) {
        dump += `TABLE ${table}: ERROR ${String(error)}
`;
      }
    }
    await writeFile(
      '/tmp/zz-sse-text.log',
      `status=${response.status} ct=${response.headers.get('content-type')} len=${text.length}\n` +
        `jsonStatus=${jsonPage.statusCode} jsonBody=${jsonPage.body.slice(0, 400)}\n---TABLES---\n${dump}---SSE---\n${text}`
    );
  } finally {
    abort.abort();
    try {
      await host?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}, 90_000);
