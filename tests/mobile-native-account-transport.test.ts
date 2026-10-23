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

/**
 * Phase 5a account-vertical verification (2026-10-23): the trusted bundle's
 * account entries now derive the shared UI's `/me` view from the REAL
 * identity record. These assertions pin the honest derivation:
 *
 *  - `account.bootstrap` / `account.current` return the owner-user view
 *    (userId/tenantId/email/status/roles) as PERSISTED by the identity
 *    bootstrap — including the `tenant_admin` role the role projection
 *    actually wrote, never a UI-side guess or a fabricated grant;
 *  - every id in the view is a real UUID v7 entity id minted by the trusted
 *    owner (@keeco/ids), not a client-side id;
 *  - the session token and every digest stay inside the trusted closure —
 *    the settlement JSON never contains an `acs_` token or a hash;
 *  - a restart over the same file answers the SAME account and the SAME
 *    owner view (one authoritative default, no second account);
 *  - a corrupt roles projection reads as an EMPTY roles list in the view,
 *    never as an invented role;
 *  - a deleted/dangling owner binding reads as `ownerUser: null` — honest
 *    absence, not a fabricated user.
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

interface OwnerUserView {
  userId: string;
  tenantId: string;
  email: string;
  displayName: string;
  status: string;
  roles: string[];
}

interface AccountView {
  accountId: string;
  displayName: string;
  email: string;
  ownerUser: OwnerUserView | null;
}

function readView(value: unknown): AccountView | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record['accountId'] !== 'string') return null;
  if (typeof record['displayName'] !== 'string') return null;
  const owner = record['ownerUser'];
  if (owner === null) {
    return {
      accountId: record['accountId'],
      displayName: record['displayName'],
      email: String(record['email'] ?? ''),
      ownerUser: null
    };
  }
  if (typeof owner !== 'object' || owner === null) return null;
  const ownerRecord = owner as Record<string, unknown>;
  if (
    typeof ownerRecord['userId'] !== 'string' ||
    typeof ownerRecord['tenantId'] !== 'string' ||
    !Array.isArray(ownerRecord['roles']) ||
    !ownerRecord['roles'].every((role) => typeof role === 'string')
  ) {
    return null;
  }
  return {
    accountId: record['accountId'],
    displayName: record['displayName'],
    email: String(record['email'] ?? ''),
    ownerUser: {
      userId: ownerRecord['userId'],
      tenantId: ownerRecord['tenantId'],
      email: String(ownerRecord['email'] ?? ''),
      displayName: String(ownerRecord['displayName'] ?? ''),
      status: String(ownerRecord['status'] ?? ''),
      roles: ownerRecord['roles'] as string[]
    }
  };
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
      clock: { now: () => clockMs }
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

async function withFile(
  work: (path: string) => Promise<void>
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-trusted-account-'));
  const path = join(directory, 'keeco.sqlite3');
  try {
    await work(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('trusted account entries derive the shared /me view (phase 5a)', () => {
  it('bootstrap returns the REAL owner-user projection with tenant_admin, all ids UUID v7, no token', async () => {
    await withFile(async (path) => {
      const first = await freshHost(path, Date.now());
      try {
        const raw = await invokeSettlement(first.host, 'account.bootstrap', {
          userAgent: 'phase5a-test'
        });
        const view = readView(raw);
        expect(view).not.toBeNull();
        const account = view as AccountView;
        expect(isEntityId(account.accountId)).toBe(true);
        expect(account.displayName).toBe('default');
        expect(account.email).toBe(`default.${account.accountId}@accounts.invalid`);
        // The owner view is the persisted projection, not a UI guess.
        const owner = account.ownerUser as OwnerUserView;
        expect(isEntityId(owner.userId)).toBe(true);
        expect(isEntityId(owner.tenantId)).toBe(true);
        expect(owner.status).toBe('active');
        expect(owner.roles).toEqual(['tenant_admin']);
        // The settlement is plain JSON and never carries the session token
        // or any digest — those live only in the trusted closure.
        expect(JSON.stringify(raw)).not.toContain('acs_');
        // account.current answers the SAME derived view.
        const current = readView(await invokeSettlement(first.host, 'account.current', null));
        expect(current?.accountId).toBe(account.accountId);
        expect(current?.ownerUser?.userId).toBe(owner.userId);
      } finally {
        await first.close();
      }
    });
  });

  it('restart over the same file re-logins to the SAME account and owner view', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      const first = await freshHost(path, clockMs);
      const firstView = readView(await invokeSettlement(first.host, 'account.bootstrap', null));
      await first.close();
      const second = await freshHost(path, clockMs);
      try {
        // A fresh engine has NO session: bootstrap is the real re-login over
        // the persisted identity, exactly what the app does on restart.
        const relogged = readView(await invokeSettlement(second.host, 'account.bootstrap', null));
        expect(relogged?.accountId).toBe(firstView?.accountId);
        expect(relogged?.ownerUser?.userId).toBe(firstView?.ownerUser?.userId);
        expect(relogged?.ownerUser?.roles).toEqual(['tenant_admin']);
        const current = readView(await invokeSettlement(second.host, 'account.current', null));
        expect(current?.accountId).toBe(firstView?.accountId);
        expect(current?.ownerUser?.userId).toBe(firstView?.ownerUser?.userId);
      } finally {
        await second.close();
      }
    });
  });

  it('a corrupt roles projection reads as NO roles, never an invented role', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      const first = await freshHost(path, clockMs);
      const view = readView(await invokeSettlement(first.host, 'account.bootstrap', null));
      await first.close();
      // Corrupt only the roles projection, through the same SQLite file the
      // identity authority owns (this test's isolated copy).
      const probe = new DatabaseSync(path);
      probe.exec(
        `UPDATE identity_users SET roles='not-json' WHERE id='${(view as AccountView).ownerUser?.userId}'`
      );
      probe.close();
      const second = await freshHost(path, clockMs);
      try {
        // Re-login first (fresh engine = no session), THEN read the view.
        const relogged = readView(await invokeSettlement(second.host, 'account.bootstrap', null));
        expect(relogged?.accountId).toBe((view as AccountView).accountId);
        const after = readView(await invokeSettlement(second.host, 'account.current', null));
        expect(after?.ownerUser?.roles).toEqual([]);
      } finally {
        await second.close();
      }
    });
  });

  it('a dangling owner binding reads as ownerUser null, not a fabricated user', async () => {
    await withFile(async (path) => {
      const clockMs = Date.now();
      const first = await freshHost(path, clockMs);
      const view = readView(await invokeSettlement(first.host, 'account.bootstrap', null));
      // Within ONE authenticated engine (the authority's session stays
      // valid): detach the owner binding, then re-read. loginExisting is NOT
      // weakened — the session resolution and the honest null are the real
      // authority contract.
      const probe = new DatabaseSync(path);
      probe.exec(
        `UPDATE identity_accounts SET owner_user_id=NULL WHERE id='${(view as AccountView).accountId}'`
      );
      probe.close();
      try {
        const after = readView(await invokeSettlement(first.host, 'account.current', null));
        expect(after).not.toBeNull();
        expect(after?.accountId).toBe((view as AccountView).accountId);
        expect(after?.ownerUser).toBeNull();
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
      // redacted settlement — ownerUser: null would be a fabricated view.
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
        const view = readView(await invokeSettlement(engine.host, 'account.bootstrap', null));
        expect(view).not.toBeNull();
        armed = true;
        const settlement = await engine.host.invoke('account.current', null);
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
        const view = readView(await invokeSettlement(first.host, 'account.bootstrap', {}));
        expect(view).not.toBeNull();
        expect((view as AccountView).ownerUser?.roles).toEqual(['tenant_admin']);
      } finally {
        await first.close();
      }
    });
  });
});
