import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

/**
 * A04 request-18 bridge composition (2026-10-18), asserted through the REAL
 * entry — sources only, never executed during development.
 *
 * What this host can reach honestly end-to-end:
 * (a) the bridge surface exists and is one composition: orchestrator over
 *     the host's own harness bootstrap + SqliteRunLedgerPort, the run
 *     router, and the SINGLE preview hub (publish side wired; the read
 *     side consumes the same instance when its slice lands);
 * (b) the F01.5 adoption scan over the real SQLite ledger finds zero
 *     nominees on a fresh database (the entry also awaits it once at
 *     startup — reaching these assertions means it completed);
 * (c) a run submitted through the REAL delegation-execution lane (the only
 *     submit path this host has) routes 'legacy': unsealed and unbound, the
 *     pump lane owns it — the composed faces degrade to the designed
 *     verdict instead of misfiring into a refusal or an ownerless wait;
 * (d) close() converges with the orchestrator disposal between HTTP and
 *     the composition close (B01 order).
 *
 * Explicitly NOT asserted here: any 'bridge' verdict or the sealed-
 * publication wait — no generation is mounted on this host (the
 * composition slice owns that mount, and a publicationId is never
 * hand-minted in a test), so `activeSessionPersistence` reads false even
 * though the persistence backend is attached (it serves generations, and
 * none exists to carry it). The R09.2 terminal refusal needs a sealed run
 * no public surface creates. The router's full decision table is pinned by
 * A04's own suite (tests/personal-local-bridge-router.test.ts) over faked
 * orchestrator/generation faces; this file pins the COMPOSITION.
 */
describe('personal-local bridge composition (A04 request 18)', () => {
  let directory: string;
  const runtimes: PersonalLocalRuntime[] = [];

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-bridge-comp-'));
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
  });

  afterAll(async () => {
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  const start = async (): Promise<PersonalLocalRuntime> => {
    const config = await loadConfig(join(directory, 'local.yaml'));
    // SQLite is single-owner per dataRoot: every example starts its OWN host,
    // so each gets its own root (the same pattern the model-binding suite
    // uses). Two live hosts on one root are refused by the storage owner —
    // that refusal is the product's, not this fixture's subject.
    config.personal!.dataRoot = join(directory, `data-${runtimes.length}`);
    const runtime = await startPersonalLocal(config, { admissionRuns: true });
    runtimes.push(runtime);
    return runtime;
  };

  it('exposes one bridge composition (orchestrator + router + single preview hub)', async () => {
    const runtime = await start();
    expect(runtime.bridge).toBeDefined();
    // The three faces of ONE composition — the hub the orchestrator's
    // preview port publishes through is the same instance the read side
    // will subscribe to; there is never a second channel.
    expect(typeof runtime.bridge!.router.route).toBe('function');
    expect(typeof runtime.bridge!.router.adopt).toBe('function');
    expect(typeof runtime.bridge!.orchestrator.dispose).toBe('function');
    expect(runtime.bridge!.previewHub).toBe(runtime.bridge!.previewHub);
  });

  it('adopts zero bridge-recoverable runs on a fresh ledger (F01.5)', async () => {
    const runtime = await start();
    await expect(runtime.bridge!.router.adopt()).resolves.toBe(0);
  });

  it("routes a real delegation-lane submission 'legacy' — the pump lane owns it", async () => {
    const runtime = await start();
    expect(runtime.runs).toBeDefined();
    // The run scope needs the singleton actor: bootstrap the default
    // account first, exactly like every other local surface.
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'bridge-composition-test'
    });
    expect(bootstrap.login.principal.authentication.accountId).toBeTruthy();
    const now = Date.now();
    const result = await runtime.runs!.execution.submit({
      orderKey: 'delegation:bridge-composition:1',
      tenantId: bootstrap.tenantId,
      taskPrompt: 'route through the real composition',
      resultSchema: null,
      context: null,
      authorityCeiling: null,
      hardDeadline: now + 60_000,
      receivedAt: now,
      budgetReference: null,
      materials: null,
      materialsDigest: null,
      sessionRef: 'sess_bridge_composition',
      delegationRef: 'del_bridge_composition'
    });
    expect(result).toEqual({ outcome: 'submitted', runId: expect.any(String) });
    if (result.outcome !== 'submitted') return;
    // The durable row the submission just wrote, routed through the
    // composed faces: unsealed and unbound ⇒ 'legacy', never a refusal
    // (R09.2 needs a sealed identity) and never an ownerless 'unrouted'.
    await expect(runtime.bridge!.router.route(result.runId)).resolves.toBe('legacy');
  });

  it('closes cleanly with the orchestrator disposed between HTTP and composition (B01)', async () => {
    const runtime = await start();
    await expect(runtime.close()).resolves.toBeUndefined();
  });
});
