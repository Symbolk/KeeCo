import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

/**
 * §9.7 IdentityClaimState read route (A05 renderer request, assembled
 * 2026-10-18; recomposed for A03's claimInFlight delivery + steady-state
 * ruling) — sources only, never executed during development.
 *
 * Through the REAL entry over HTTP, the stakes this host can reach honestly:
 * (a) the view is principal-scoped: anonymous callers never see one (the
 *     app-core /api/ gate answers 401 before the gatherer runs);
 * (b) a bootstrapped, never-claimed host renders the steady state A03
 *     ruled: unclaimed AND claimable — decision=null (merge ledger has no
 *     survivor for the local default), claimInFlight=false over the real
 *     claim store (zero plans), attempt-time facts neutral-true ("no known
 *     blocker"; /plan re-proves at attempt time).
 *
 * The typed 503 stays for the two designed cases (no local default subject;
 * claim store without/failing the optional claimInFlight face) and is
 * asserted at the unit level by A03's port suite — through THIS entry the
 * composed store always has the face. Explicitly NOT asserted here: the
 * `claimed`/`claiming` renders through this entry. Reaching them needs a
 * second (migrated) identity or an unfinished plan beside the singleton
 * default — the end-to-end belongs to A05's unified verification with a
 * real second host. Their halves are pinned where their owners froze them:
 * the merge chain (personal-local-account-merge), the unfinished-plan
 * predicate (account-claim), and the projection (account-claim-state).
 */

describe('personal-local identity claim view (§9.7)', () => {
  const directories: string[] = [];
  const runtimes: PersonalLocalRuntime[] = [];

  /**
   * One fresh host root per test. The SQLite owner is single-writer per data
   * root by design: two live runtimes over the SAME file make the second
   * composition fail `Plugin @keeco/storage-sqlite is not active`, which is
   * a test-isolation defect, not a product behaviour. Every sibling entry
   * test gives each runtime its own root for the same reason.
   */
  const newHostRoot = async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-claim-view-'));
    directories.push(directory);
    await writeFile(
      join(directory, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
    return join(directory, 'local.yaml');
  };

  afterAll(async () => {
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    for (const directory of directories) await rm(directory, { recursive: true, force: true });
  });

  it('never renders a view for an anonymous caller', async () => {
    const config = await loadConfig(await newHostRoot());
    const runtime = await startPersonalLocal(config);
    runtimes.push(runtime);
    // The local-default boundary requires the configured origin's host; the
    // same header every sibling in-process entry test presents.
    const response = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/connections/identity-claim',
      headers: { host: '127.0.0.1' }
    });
    expect(response.statusCode).toBe(401);
    // No partial view leaks in the error body either.
    expect(response.json().state).toBeUndefined();
  });

  it('renders the steady unclaimed+claimable state on a bootstrapped, never-claimed host', async () => {
    const config = await loadConfig(await newHostRoot());
    const runtime = await startPersonalLocal(config);
    runtimes.push(runtime);
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'claim-view-test'
    });
    const response = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/connections/identity-claim',
      headers: {
        host: '127.0.0.1',
        cookie: `keeco_session=${bootstrap.login.token}`
      }
    });
    expect(response.statusCode).toBe(200);
    // A03's steady-state ruling, exactly: no terminal decision, no unfinished
    // plan over the real claim store, attempt-time facts neutral-true — so
    // the view renders unclaimed with nothing standing in the way. The local
    // default's own id is the subject, never a client-supplied one.
    expect(response.json()).toEqual({
      state: 'unclaimed',
      localDefaultId: bootstrap.login.principal.authentication.accountId,
      claimable: true,
      blockers: []
    });
  });
});
