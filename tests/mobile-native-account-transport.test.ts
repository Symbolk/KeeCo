import { mobileTestSecrets } from './helpers/mobile-secrets.js';
import type { TrustedLocalOwnerView } from '../apps/mobile/host/trusted-entries.js';
import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { isEntityId } from '@keeco/ids';
import {
  TRUSTED_HOST_ABI,
  adoptTrustedBundle,
  type TrustedBundleGlobal,
  type TrustedEngineHost,
  type TrustedHostTimer
} from '../apps/mobile/host/trusted-engine-host.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';
import type { MobileSqliteBinding } from '../apps/mobile/host/sqlite-binding.js';

/** Runs the actual portable bundle in a bare VM over an isolated SQLite file.
 * This verifies the bridge and persistence, not a native OS installation. */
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

type OwnerView = TrustedLocalOwnerView;
function readView(raw: unknown): OwnerView | null {
  if (!raw || typeof raw !== 'object' || !('kind' in raw) || raw.kind !== 'local-owner')
    return null;
  return raw as OwnerView;
}

/**
 * Unwraps one engine settlement: `host.invoke` answers
 * `{ kind: 'completion', ok, result | failure }` — the view assertions below
 * must see `ok: true` and read `result`, and the no-secrets check inspects
 * the WHOLE settlement, not just the result.
 */
async function invokeSettlement(
  host: TrustedEngineHost,
  entry: string,
  payload: unknown
): Promise<unknown> {
  const settlement = await host.invoke(entry, payload);
  expect(settlement.ok).toBe(true);
  if (!settlement.ok) throw new Error(`entry ${entry} failed: ${settlement.failure.code}`);
  return settlement.result;
}

/** A fresh host over the SAME file: the restart path the app really takes. */
async function freshHost(
  path: string,
  clockMs: number,
  bindingOverride?: MobileSqliteBinding
): Promise<{ host: TrustedEngineHost; close: () => Promise<void> }> {
  const source = await readFile(BUNDLE_FILE, 'utf8');
  const context = createContext(Object.create(null));
  runInContext('try { delete globalThis.TextEncoder } catch {};', context);
  runInContext(source, context);
  const bundle = runInContext('keecoTrusted', context) as TrustedBundleGlobal;
  const binding = bindingOverride ?? new NodeSqliteBinding(path, new DatabaseSync(path));
  const { host } = adoptTrustedBundle(bundle, TRUSTED_HOST_ABI, nodeTimer);
  let closed = false;
  await host.engine.initialize({
    facilities: {
      crypto: cryptoFacility,
      sqlite: binding,
      clock: { now: () => clockMs },
      secrets: mobileTestSecrets(path)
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
  const directory = await mkdtemp(join(tmpdir(), 'keeco-trusted-account-'));
  const path = join(directory, 'keeco.sqlite3');
  try {
    await work(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('trusted owner entries derive the shared /me view', () => {
  it('bootstrap returns host owner and UUID v7 device identity without accounts or tokens', async () => {
    await withFile(async (path) => {
      const first = await freshHost(path, Date.now());
      try {
        const raw = await invokeSettlement(first.host, 'owner.bootstrap', {
          userAgent: 'phase5a-test'
        });
        const view = readView(raw);
        expect(view).not.toBeNull();
        const account = view as OwnerView;
        expect(isEntityId(account.ownerId)).toBe(true);
        expect(account.kind).toBe('local-owner');
        expect(isEntityId(account.deviceId)).toBe(true);
        for (const key of ['accountId', 'email', 'displayName', 'roles', 'token'])
          expect(account).not.toHaveProperty(key);
        // The owner view is the persisted projection, not a UI guess.
        const owner = account.scope as OwnerView['scope'];
        expect(isEntityId(owner.userId)).toBe(true);
        expect(isEntityId(owner.tenantId)).toBe(true);
        expect(owner.status).toBe('active');
        expect(owner).not.toHaveProperty('roles');
        // The settlement is plain JSON and never carries the session token
        // or any digest — those live only in the trusted closure.
        expect(JSON.stringify(raw)).not.toContain('acs_');
        // account.current answers the SAME derived view.
        const current = readView(await invokeSettlement(first.host, 'owner.current', null));
        expect(current?.ownerId).toBe(account.ownerId);
        expect(current?.scope?.userId).toBe(owner.userId);
      } finally {
        await first.close();
      }
    });
  });

  it('restart keeps the same owner, device and local scope', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      const first = await freshHost(path, clockMs);
      const firstView = readView(await invokeSettlement(first.host, 'owner.bootstrap', null));
      await first.close();
      const second = await freshHost(path, clockMs);
      try {
        // A fresh engine has NO session: bootstrap is the real re-login over
        // the persisted identity, exactly what the app does on restart.
        const relogged = readView(await invokeSettlement(second.host, 'owner.bootstrap', null));
        expect(relogged?.ownerId).toBe(firstView?.ownerId);
        expect(relogged?.scope?.userId).toBe(firstView?.scope?.userId);
        expect(relogged?.deviceId).toBe(firstView?.deviceId);
        const current = readView(await invokeSettlement(second.host, 'owner.current', null));
        expect(current?.ownerId).toBe(firstView?.ownerId);
        expect(current?.scope?.userId).toBe(firstView?.scope?.userId);
      } finally {
        await second.close();
      }
    });
  });

  it('legacy user role metadata cannot create account roles in the owner view', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      const first = await freshHost(path, clockMs);
      const view = readView(await invokeSettlement(first.host, 'owner.bootstrap', null));
      await first.close();
      // Corrupt only the roles projection, through the same SQLite file the
      // identity authority owns (this test's isolated copy).
      const probe = new DatabaseSync(path);
      probe.exec(
        `UPDATE identity_users SET roles='not-json' WHERE id='${(view as OwnerView).scope?.userId}'`
      );
      probe.close();
      const second = await freshHost(path, clockMs);
      try {
        // Re-login first (fresh engine = no session), THEN read the view.
        const relogged = readView(await invokeSettlement(second.host, 'owner.bootstrap', null));
        expect(relogged?.ownerId).toBe((view as OwnerView).ownerId);
        const after = readView(await invokeSettlement(second.host, 'owner.current', null));
        expect(after?.scope).not.toHaveProperty('roles');
      } finally {
        await second.close();
      }
    });
  });

  it('a disabled owner scope ends the session and cannot silently rebootstrap', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      const first = await freshHost(path, clockMs);
      const view = readView(await invokeSettlement(first.host, 'owner.bootstrap', null));
      // Revocation must fail closed within the already authenticated engine.
      const probe = new DatabaseSync(path);
      probe.exec(
        `UPDATE identity_users SET status='disabled' WHERE id='${(view as OwnerView).scope.userId}'`
      );
      probe.close();
      try {
        const after = await first.host.invoke('owner.current', null);
        expect(after.ok).toBe(false);
        const retry = await first.host.invoke('owner.bootstrap', null);
        expect(retry.ok).toBe(false);
      } finally {
        await first.close();
      }
    });
  });

  it('an owner READ FAILURE is a typed entry failure, never a silent null or raw path', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      // Fault injection at the binding boundary: after bootstrap, every read
      // touching the owner join fails. The entry must degrade to a typed
      // redacted settlement — scope: null would be a fabricated view.
      let armed = false;
      const inner = new NodeSqliteBinding(path, new DatabaseSync(path));
      const binding: MobileSqliteBinding = {
        path: inner.path,
        exclusive: inner.exclusive,
        execute(sql, params) {
          if (armed && sql.includes('JOIN identity_users')) {
            throw new Error(`injected owner read failure at ${path}`);
          }
          return inner.execute(sql, params);
        },
        executeScript: (sql) => inner.executeScript(sql),
        close: () => inner.close()
      };
      const engine = await freshHost(path, clockMs, binding);
      try {
        const view = readView(await invokeSettlement(engine.host, 'owner.bootstrap', null));
        expect(view).not.toBeNull();
        armed = true;
        const settlement = await engine.host.invoke('owner.current', null);
        expect(settlement.ok).toBe(false);
        if (!settlement.ok) {
          expect(settlement.failure.code).toBe('trusted_entry_failed');
        }
        // Redaction: the injected message quoted the DB path; the settlement
        // must not carry it (nor any token).
        const raw = JSON.stringify(settlement);
        expect(raw).not.toContain(path);
        expect(raw).not.toContain(tmpdir());
        expect(raw).not.toContain('injected owner read failure');
        expect(raw).not.toContain('acs_');
      } finally {
        armed = false;
        await engine.close();
      }
    });
  });

  it('accepts the {} bootstrap payload as the exact same call as null', async () => {
    await withFile(async (path) => {
      const first = await freshHost(path, Date.now());
      try {
        const view = readView(await invokeSettlement(first.host, 'owner.bootstrap', {}));
        expect(view).not.toBeNull();
        expect((view as OwnerView).kind).toBe('local-owner');
      } finally {
        await first.close();
      }
    });
  });
});
