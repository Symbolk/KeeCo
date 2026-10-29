import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { createCipheriv, createDecipheriv, createHash, randomBytes, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { isEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteSessionStore } from '@keeco/session';
import {
  TRUSTED_HOST_ABI,
  adoptTrustedBundle,
  type TrustedBundleGlobal,
  type TrustedEngineHost,
  type TrustedHostTimer
} from '../apps/mobile/host/trusted-engine-host.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * Phase 5b durable conversation-slice verification (2026-10-23): the trusted
 * bundle's session/model entries run the SAME SQLite owners the desktop
 * composition uses, on the ONE driver the identity authority claimed. These
 * assertions pin the durable, authorized, honest behavior:
 *
 *  - `session.create` mints a UUID v7 id INSIDE the trusted owner and adds
 *    the owner membership itself; `session.list` returns it; a fresh engine
 *    over the SAME file (the app's real restart path) still lists the SAME
 *    session — durable persistence, not an in-memory mirror;
 *  - a second bootstrap on the restarted engine resolves the SAME account
 *    (one authoritative default) and the session stays reachable;
 *  - `session.history` answers the persisted items (honestly empty until the
 *    execution stage appends) and REFUSES a foreign/unknown session id with
 *    a typed failure, never an empty fake success;
 *  - `model.provider.save` / `model.model.save` / `model.settings.save` run
 *    the REAL catalog service: provider with a WRITE-ONLY api key (sealed by
 *    the host secrets facility), registered model, account-keyed preference
 *    — all durable across a real engine restart, with the plaintext key
 *    NEVER appearing in any settlement;
 *  - an `apiKey` in the preference payload is REFUSED typed — keys belong to
 *    `model.provider.save` only;
 *  - `session.list` paginates at 50 with a REAL cursor when more durable
 *    sessions exist — inside a bare realm that has no TextEncoder, no
 *    TextDecoder and no Buffer;
 *  - `agent.catalog` reports the ONE native built-in agent with a COMPUTED
 *    availability verdict (fresh realm: no model configured, no fetch →
 *    executionAvailable false with both gaps named in `missing`);
 *  - malformed payloads fail `trusted_payload_invalid`, and no settlement
 *    ever carries SQL text or the session token.
 *
 * WRITTEN, NOT RUN during development (repository freeze rule); the
 * supervisor's unified verification executes it against the freshly built
 * `dist-trusted/trusted-identity.js`.
 */

const BUNDLE_FILE = join(process.cwd(), 'apps/mobile/dist-trusted/trusted-identity.js');
const SETTINGS = { sessionTtlMs: 60_000, rememberMeTtlMs: 600_000 };

const cryptoFacility = {
  getRandomValues(bytes: Uint8Array): Uint8Array {
    return webcrypto.getRandomValues(bytes);
  },
  sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
  },
  randomUrlSafeToken(): string {
    return randomBytes(32).toString('base64url');
  }
};

const nodeTimer: TrustedHostTimer = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

interface Settlement {
  ok: boolean;
  result?: unknown;
  failure?: { code: string; detail?: string };
}

/** Unwraps one engine settlement, asserting success and returning the result. */
async function ok(
  host: TrustedEngineHost,
  entry: string,
  payload: unknown
): Promise<Record<string, unknown>> {
  const settlement = (await host.invoke(entry, payload)) as Settlement;
  expect(settlement.ok).toBe(true);
  return settlement.result as Record<string, unknown>;
}

/** One settlement kept whole, for the no-secrets scan. */
async function raw(host: TrustedEngineHost, entry: string, payload: unknown): Promise<unknown> {
  return host.invoke(entry, payload);
}

/** A fresh engine over the given file — the restart path the app really takes. */
async function freshHost(
  path: string,
  clockMs: number
): Promise<{ host: TrustedEngineHost; close: () => Promise<void> }> {
  const source = await readFile(BUNDLE_FILE, 'utf8');
  // The native realm installs the standard structured clone facility. Keep
  // this Node harness faithful while still withholding Node byte/text APIs.
  const context = createContext({
    structuredClone,
    AbortController,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  // BARE-VM proof: the realm starts without TextEncoder, TextDecoder AND
  // Buffer — the bundle must be closed under exactly this poverty (its own
  // UTF-8 encoder, the pure byte decoder port, base64 by hand). Anything
  // Node-only in the closure would crash here, not in production.
  const missing = runInContext(
    '({ te: typeof TextEncoder, td: typeof TextDecoder, buf: typeof Buffer })',
    context
  ) as { te: string; td: string; buf: string };
  expect(missing).toEqual({ te: 'undefined', td: 'undefined', buf: 'undefined' });
  runInContext('try { delete globalThis.TextEncoder } catch {};', context);
  runInContext('try { delete globalThis.TextDecoder } catch {};', context);
  runInContext(source, context);
  const bundle = runInContext('keecoTrusted', context) as TrustedBundleGlobal;
  const binding = new NodeSqliteBinding(path, new DatabaseSync(path));
  // A REAL secrets facility (AES-256-GCM, key derived from the fixture path
  // so a restart over the same file reopens what it sealed). This is the
  // host port the native Keystore adapter occupies in production.
  const secretsKey = createHash('sha256').update(`secrets:${path}`).digest();
  const secretsFacility = {
    seal(plaintext: string): string {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', secretsKey, nonce);
      const sealed = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
        cipher.getAuthTag()
      ]);
      return `test1.${Buffer.concat([nonce, sealed]).toString('base64')}`;
    },
    open(ref: string): string | null {
      // null ONLY for a ref this facility never sealed ("nonexistent").
      if (!ref.startsWith('test1.')) return null;
      const raw = Buffer.from(ref.slice('test1.'.length), 'base64');
      const nonce = raw.subarray(0, 12);
      const tag = raw.subarray(raw.length - 16);
      const data = raw.subarray(12, raw.length - 16);
      const decipher = createDecipheriv('aes-256-gcm', secretsKey, nonce);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    }
  };
  const { host } = adoptTrustedBundle(bundle, TRUSTED_HOST_ABI, nodeTimer);
  let closed = false;
  await host.engine.initialize({
    facilities: {
      crypto: cryptoFacility,
      sqlite: binding,
      clock: { now: () => clockMs },
      secrets: secretsFacility
    },
    settings: SETTINGS
  });
  return {
    host,
    close: async () => {
      if (closed) return;
      closed = true;
      try {
        await host.engine.close();
      } finally {
        binding.close();
      }
    }
  };
}

async function withFile(work: (path: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-trusted-session-'));
  const path = join(directory, 'keeco.sqlite3');
  try {
    await work(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const readSessions = (value: unknown): { sessionId: string; title: string }[] => {
  const record = value as Record<string, unknown>;
  expect(Array.isArray(record['sessions'])).toBe(true);
  return (record['sessions'] as Record<string, unknown>[]).map((session) => ({
    sessionId: String(session['sessionId']),
    title: String(session['title'])
  }));
};

describe('trusted session/model entries are durable and authorized (phase 5b)', () => {
  it('projects actual Cordis memory and meeting owners only for the authenticated account and changes generations on host restart', async () => {
    await withFile(async (path) => {
      let engine = await freshHost(path, Date.now());
      try {
        const denied = await raw(engine.host, 'runtime.ui.snapshot', null) as Settlement;
        expect(denied.ok).toBe(false);
        await ok(engine.host, 'account.bootstrap', null);
        const read = async () => {
          const result = await ok(engine.host, 'runtime.ui.snapshot', null);
          return (result.bindings as { pluginKey: string; active: boolean; version: string; generation: string | null }[]).sort((a, b) => a.pluginKey.localeCompare(b.pluginKey));
        };
        const first = await read();
        expect(first.map(row => row.pluginKey)).toEqual(['keeco.meeting', 'keeco.memory']);
        expect(first.every(row => row.active && row.generation !== null)).toBe(true);
        expect(first[0]).toMatchObject({ active: true, version: '0.1.0' });
        expect(first[0]!.generation).toEqual(expect.any(String));
        expect(await read()).toEqual(first);
        await engine.close();
        engine = await freshHost(path, Date.now());
        await ok(engine.host, 'account.bootstrap', null);
        const next = await read();
        expect(next[0]).toMatchObject({ active: true, version: '0.1.0' });
        expect(next.every((row, index) => row.active && row.generation !== first[index]!.generation)).toBe(true);
      } finally {
        await engine.close();
      }
    });
  });

  it('creates a project meeting once and refuses changed retries or foreign projects', async () => {
    await withFile(async (path) => {
      let engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        const created = await ok(engine.host, 'project.create', {
          name: '会议项目',
          commandKey: 'meeting-project-create'
        });
        const project = created['project'] as { id: string };
        const input = {
          title: '会议记录',
          commandKey: 'meeting-session-retry',
          projectId: project.id
        };
        const session = await ok(engine.host, 'session.create', input);
        const sessionId = session['sessionId'];
        expect(isEntityId(String(sessionId))).toBe(true);
        expect((await ok(engine.host, 'session.create', input))['sessionId']).toBe(sessionId);
        expect(
          await ok(engine.host, 'session.create', { ...input, title: '改变的标题' })
        ).toMatchObject({ ok: false, status: 409 });
        expect(
          await ok(engine.host, 'session.create', {
            ...input,
            commandKey: 'other-meeting-request',
            projectId: '0192abba-0000-7000-8000-000000000099'
          })
        ).toMatchObject({ ok: false, status: 403 });
        const rows = await ok(engine.host, 'project.sessions', { projectId: project.id });
        expect(rows['sessions']).toEqual([expect.objectContaining({ id: sessionId })]);
        expect(readSessions(await ok(engine.host, 'session.list', null))).toHaveLength(1);
        await engine.close();
        engine = await freshHost(path, Date.now());
        await ok(engine.host, 'account.bootstrap', null);
        expect((await ok(engine.host, 'session.create', input))['sessionId']).toBe(sessionId);
        expect(readSessions(await ok(engine.host, 'session.list', null))).toHaveLength(1);
      } finally {
        await engine.close();
      }
    });
  });
  it('session.create mints UUID v7 inside the owner and survives a real engine restart', async () => {
    await withFile(async (path) => {
      const first = await freshHost(path, Date.now());
      let created: Record<string, unknown> | undefined;
      let accountId: string | undefined;
      try {
        const bootstrapped = await ok(first.host, 'account.bootstrap', {
          userAgent: 'phase5b-test'
        });
        accountId = String(bootstrapped['accountId']);
        created = (await ok(first.host, 'session.create', {
          title: 'durable conversation'
        })) as Record<string, unknown>;
        expect(isEntityId(String(created['sessionId']))).toBe(true);
        expect(created['title']).toBe('durable conversation');
        expect(created['lifecycle']).toBe('open');
        // The SAME engine lists it immediately.
        const live = readSessions(await ok(first.host, 'session.list', null));
        expect(live).toEqual([
          { sessionId: String(created['sessionId']), title: 'durable conversation' }
        ]);
      } finally {
        await first.close();
      }

      // Restart: fresh engine, same file — the REAL durability path.
      const second = await freshHost(path, Date.now() + 1000);
      try {
        const again = await ok(second.host, 'account.bootstrap', {
          userAgent: 'phase5b-restart'
        });
        // One authoritative default account, not a second one.
        expect(String(again['accountId'])).toBe(accountId);
        const persisted = readSessions(await ok(second.host, 'session.list', null));
        expect(persisted).toEqual([
          { sessionId: String(created?.['sessionId']), title: 'durable conversation' }
        ]);
      } finally {
        await second.close();
      }
    });
  });

  it('an empty native event cursor preserves the first event across an engine restart', async () => {
    await withFile(async path => {
      let engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        const created = await ok(engine.host, 'session.create', { title: '空事件流' });
        const sessionId = String(created['sessionId']);
        const first = await ok(engine.host, 'session.events.poll', { sessionId, from: 'head' });
        expect(first['events']).toEqual([]);
        const cursor = String(first['cursor']);
        expect(JSON.parse(Buffer.from(cursor, 'base64url').toString()).q).toBe(-1);
        await engine.close();
        // Persist a storage event through the shared owner; no model or run.
        const db = await SqliteDatabase.open(path);
        try {
          const row = (await db.query('SELECT tenant_id,owner_id FROM sessions WHERE id=?', [sessionId])).rows[0]!;
          const store = new SqliteSessionStore(db, {
            bindSessionRun: async () => { throw new Error('No execution in event cursor test'); }
          });
          await store.appendEvents({ tenantId: String(row['tenant_id']) }, sessionId, [{
            eventId: 'first-native-title', type: 'session.renamed',
            actor: { type: 'human', id: String(row['owner_id']) },
            source: { kind: 'session', id: sessionId, eventId: 'first-native-title' },
            payload: { title: '事件零', revision: 1 }, occurredAt: new Date()
          }]);
        } finally { await db.close(); }
        engine = await freshHost(path, Date.now());
        await ok(engine.host, 'account.bootstrap', null);
        const next = await ok(engine.host, 'session.events.poll', { sessionId, cursor });
        expect(next['events']).toMatchObject([{ seq: '0', type: 'session.renamed', payload: { title: '事件零' } }]);
      } finally { await engine.close(); }
    });
  });

  it('session.history answers honest empty items for a persisted session and refuses foreign ids', async () => {
    await withFile(async (path) => {
      const engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        const created = await ok(engine.host, 'session.create', { title: 'history' });
        const history = await ok(engine.host, 'session.history', {
          sessionId: created['sessionId']
        });
        // Honest emptiness: no execution stage has appended items yet.
        expect(history['items']).toEqual([]);
        expect(history['sessionId']).toBe(created['sessionId']);

        // A session id that was never persisted (or belongs to someone else)
        // is a typed refusal, never an empty fake success.
        const foreign = (await raw(engine.host, 'session.history', {
          sessionId: '0199f0b6-0000-7000-8000-000000000000'
        })) as Settlement;
        expect(foreign.ok).toBe(false);
        expect(foreign.failure?.code).toBe('trusted_entry_failed');
      } finally {
        await engine.close();
      }
    });
  });

  it('real provider+model config: durable preference, sealed key, nothing leaks', async () => {
    await withFile(async (path) => {
      const first = await freshHost(path, Date.now());
      let accountId: string | undefined;
      try {
        const bootstrapped = await ok(first.host, 'account.bootstrap', null);
        accountId = String(bootstrapped['accountId']);
        // The REAL flow the settings UI drives: create a provider (with a
        // WRITE-ONLY api key the secrets facility seals), register a model,
        // then save the default-model preference — all through the REAL
        // catalog service inside the bundle.
        const provider = await ok(first.host, 'model.provider.save', {
          providerKey: 'openai-test',
          name: 'Test Provider',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test-1234567890abcdef'
        });
        expect(provider['provider']).toMatchObject({
          providerKey: 'openai-test',
          hasCredential: true
        });
        // The plaintext key NEVER crosses the ABI in either direction.
        expect(JSON.stringify(provider)).not.toContain('sk-test-1234567890abcdef');

        const model = await ok(first.host, 'model.model.save', {
          providerId: (provider['provider'] as Record<string, unknown>)['id'],
          modelId: 'gpt-test-1',
          displayName: 'GPT Test'
        });
        expect(model['model']).toMatchObject({ modelId: 'gpt-test-1', name: 'GPT Test' });

        // no-dead-defaults is REAL: a model that does not resolve is refused.
        const dead = (await raw(first.host, 'model.settings.save', {
          defaultModelId: 'model-that-was-never-created'
        })) as Settlement;
        expect(dead.ok).toBe(false);
        expect(dead.failure?.code).toBe('trusted_entry_failed');

        const saved = await ok(first.host, 'model.settings.save', {
          defaultModelId: 'gpt-test-1'
        });
        expect(saved['defaultModelId']).toBe('gpt-test-1');
        // The display name is DERIVED by the service from the resolved model.
        expect(saved['defaultModelName']).toEqual('GPT Test');

        // api keys never enter the preference: typed refusal, nothing changed.
        const refused = (await raw(first.host, 'model.settings.save', {
          defaultModelId: 'gpt-test-1',
          apiKey: 'sk-should-never-persist'
        })) as Settlement;
        expect(refused.ok).toBe(false);
        expect(refused.failure?.code).toBe('trusted_payload_invalid');
        const after = await ok(first.host, 'model.settings.get', null);
        expect(after['defaultModelId']).toBe('gpt-test-1');
        // The saved provider reads back with an OPENED (masked) credential
        // status 'ok' — open is wired — and still no key material.
        const providers = after['providers'] as Record<string, unknown>[];
        expect(providers).toHaveLength(1);
        expect(providers[0]).toMatchObject({ providerKey: 'openai-test', credentialStatus: 'ok' });
        expect(JSON.stringify(after)).not.toContain('sk-test-1234567890abcdef');
      } finally {
        await first.close();
      }

      // Restart: SAME account, SAME provider/model/preference rows — and the
      // sealed credential still opens (deterministic fixture key).
      const second = await freshHost(path, Date.now() + 1000);
      try {
        const again = await ok(second.host, 'account.bootstrap', null);
        expect(String(again['accountId'])).toBe(accountId);
        const settings = await ok(second.host, 'model.settings.get', null);
        expect(settings['defaultModelId']).toBe('gpt-test-1');
        expect(settings['defaultModelName']).toEqual('GPT Test');
        const providers = settings['providers'] as Record<string, unknown>[];
        expect(providers).toHaveLength(1);
        expect(providers[0]).toMatchObject({ credentialStatus: 'ok' });
        const models = settings['models'] as Record<string, unknown>[];
        expect(models).toHaveLength(1);
        expect(models[0]).toMatchObject({ modelId: 'gpt-test-1' });
        expect(JSON.stringify(settings)).not.toContain('sk-test-1234567890abcdef');
      } finally {
        await second.close();
      }
    });
  });

  it('session.list paginates 50 rows with a cursor for the rest (>50 durable sessions)', async () => {
    await withFile(async (path) => {
      const engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        for (let index = 0; index < 55; index += 1) {
          await ok(engine.host, 'session.create', { title: `session-${index}` });
        }
        const page = await ok(engine.host, 'session.list', null);
        const sessions = page['sessions'] as Record<string, unknown>[];
        // The page bound is 50, and the remainder is addressed by a REAL
        // cursor produced in the bare realm (no TextDecoder, no Buffer).
        expect(sessions).toHaveLength(50);
        expect(typeof page['nextCursor']).toBe('string');
        expect(String(page['nextCursor']).length).toBeGreaterThan(0);
        // Cursor grammar is the shared cursor vocabulary.
        expect(String(page['nextCursor'])).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
        // No duplicates on the page.
        expect(new Set(sessions.map((session) => session['sessionId'])).size).toBe(50);
      } finally {
        await engine.close();
      }
    });
  });

  it('projects persist with owner-issued IDs and reject unowned reads and forged principals', async () => {
    await withFile(async (path) => {
      let engine = await freshHost(path, Date.now());
      try {
        expect(await ok(engine.host, 'project.list', null)).toMatchObject({ status: 401 });
        await ok(engine.host, 'account.bootstrap', null);
        const input = { name: '手机项目', commandKey: 'navigation-project' };
        const created = await ok(engine.host, 'project.create', input);
        const project = created['project'] as Record<string, unknown>;
        expect(isEntityId(project['id'])).toBe(true);
        expect(await ok(engine.host, 'project.create', input)).toEqual(created);
        expect(await ok(engine.host, 'project.sessions', { projectId: project['id'] })).toEqual({
          sessions: []
        });
        expect(
          await ok(engine.host, 'project.get', {
            projectId: '0192abba-0000-7000-8000-000000000099'
          })
        ).toMatchObject({ ok: false, status: 404 });
        const forged = (await raw(engine.host, 'project.create', {
          ...input,
          accountId: 'someone-else'
        })) as Settlement;
        expect(forged.failure?.code).toBe('trusted_payload_invalid');
        await engine.close();
        engine = await freshHost(path, Date.now());
        await ok(engine.host, 'account.bootstrap', null);
        const listed = await ok(engine.host, 'project.list', null);
        expect(listed).toMatchObject({ localFoldersAvailable: false, projects: [project] });
        expect(await ok(engine.host, 'project.get', { projectId: project['id'] })).toEqual(created);
      } finally {
        await engine.close();
      }
    });
  });

  it('project batch pages retain native ownership, pagination and restart state', async () => {
    await withFile(async path => {
      let engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        const project = (await ok(engine.host, 'project.create', { name: '分页项目', commandKey: 'native-project-pages' }))['project'] as { id: string };
        for (let index = 0; index < 55; index++) await ok(engine.host, 'session.create', { title: `项目会话 ${index}`, commandKey: `native-project-page-${index}`, projectId: project.id });
        const query = { projectIds: [project.id] };
        const first = (await ok(engine.host, 'project.sessionPages', { queries: [query] }))['pages'] as { ok: boolean; sessions: { id: string; projectId: string }[]; nextCursor?: { id: string; updatedAt: string } }[];
        expect(first[0]!.ok).toBe(true);
        expect(first[0]!.sessions).toHaveLength(50);
        expect(first[0]!.sessions.every(row => row.projectId === project.id)).toBe(true);
        await engine.close();
        engine = await freshHost(path, Date.now());
        await ok(engine.host, 'account.bootstrap', null);
        const second = (await ok(engine.host, 'project.sessionPages', { queries: [{ ...query, before: first[0]!.nextCursor }] }))['pages'] as typeof first;
        expect(second[0]!.sessions).toHaveLength(5);
        expect(new Set([...first[0]!.sessions, ...second[0]!.sessions].map(row => row.id)).size).toBe(55);
        const denied = (await ok(engine.host, 'project.sessionPages', { queries: [{ projectIds: [project.id, '0192abba-0000-7000-8000-000000000099'] }] }))['pages'];
        expect(denied).toEqual([{ ok: false, error: { code: 'project_denied', message: '项目不存在或不可访问。' } }]);
        const forged = await raw(engine.host, 'project.sessionPages', { queries: [query], accountId: 'forged' }) as Settlement;
        expect(forged.failure?.code).toBe('trusted_payload_invalid');
      } finally { await engine.close(); }
    });
  });

  it('title search paginates authorized conversations and rejects malformed requests', async () => {
    await withFile(async (path) => {
      const engine = await freshHost(path, Date.now());
      try {
        expect(await ok(engine.host, 'session.search', { query: '' })).toMatchObject({
          status: 401
        });
        await ok(engine.host, 'account.bootstrap', null);
        for (const title of ['导航 A', '导航 B', '无关'])
          await ok(engine.host, 'session.create', { title });
        const first = await ok(engine.host, 'session.search', { query: '导航', limit: 1 });
        const second = await ok(engine.host, 'session.search', {
          query: '导航',
          offset: 1,
          limit: 1
        });
        expect(first['hasMore']).toBe(true);
        expect(second['hasMore']).toBe(false);
        const items = [
          ...(first['items'] as Record<string, unknown>[]),
          ...(second['items'] as Record<string, unknown>[])
        ];
        expect(new Set(items.map((item) => item['id'])).size).toBe(2);
        expect(items.map((item) => item['title']).sort()).toEqual(['导航 A', '导航 B']);
        expect(
          items.every((item) => item['matchedField'] === 'title' && item['category'] === 'sessions')
        ).toBe(true);
        const malformed = (await raw(engine.host, 'session.search', {
          query: '导航',
          offset: -1
        })) as Settlement;
        expect(malformed.failure?.code).toBe('trusted_payload_invalid');
      } finally {
        await engine.close();
      }
    });
  });

  it('agent.catalog reports the one native built-in agent honestly (computed, never asserted)', async () => {
    await withFile(async (path) => {
      const engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        const catalog = await ok(engine.host, 'agent.catalog', null);
        const agents = catalog['agents'] as Record<string, unknown>[];
        expect(agents).toHaveLength(1);
        expect(agents[0]).toMatchObject({
          id: 'keeco-agent',
          builtIn: true,
          // HONEST: the execution lane is composed, but this fresh realm has
          // NO configured model (no default preference, no credentialed
          // provider) and NO fetch facility — so execution stays unavailable
          // with BOTH concrete gaps named, never a blanket false.
          executionAvailable: false,
          missing: ['model_configuration', 'model_transport']
        });
      } finally {
        await engine.close();
      }
    });
  });

  it('malformed payloads fail trusted_payload_invalid and no settlement leaks SQL or tokens', async () => {
    await withFile(async (path) => {
      const engine = await freshHost(path, Date.now());
      try {
        await ok(engine.host, 'account.bootstrap', null);
        for (const [entry, payload] of [
          ['session.create', { title: 42 }],
          ['session.create', { extra: 'x' }],
          ['session.history', { limit: 10 }],
          ['model.settings.save', { defaultModelName: 'no-id' }],
          ['agent.catalog', { any: 'thing' }]
        ] as const) {
          const settlement = (await raw(engine.host, entry, payload)) as Settlement;
          expect(settlement.ok).toBe(false);
          expect(settlement.failure?.code).toBe('trusted_payload_invalid');
        }
        // The whole settlement corpus carries no SQL text and no token
        // material across the ABI.
        const settlementText = JSON.stringify(await raw(engine.host, 'session.list', null));
        expect(settlementText).not.toMatch(/SELECT|INSERT|CREATE TABLE/);
        expect(settlementText).not.toContain('acs_');
      } finally {
        await engine.close();
      }
    });
  });

  it('entries refuse calls before any account session exists (authorization by construction)', async () => {
    await withFile(async (path) => {
      const engine = await freshHost(path, Date.now());
      try {
        // No bootstrap: the durable entries must not serve anyone.
        const settlement = (await raw(engine.host, 'session.list', null)) as Settlement;
        expect(settlement.ok).toBe(false);
        expect(settlement.failure?.code).toBe('trusted_entry_failed');
      } finally {
        await engine.close();
      }
    });
  });
});
