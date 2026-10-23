import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import type { DriverPatch } from '@keeco/agent-runtime';
import { personalLocalRegistrations } from '@keeco/plugins';
import type { DelegationOrderIdentity, DelegationOrderPayload } from '@keeco/session';
import {
  startPersonalLocal,
  type LocalHostKeyChannel,
  type PersonalLocalRuntime
} from '../apps/api/src/local-entry.js';

/**
 * A2 composition 换装 (A04 request 9, rounds 5/10/11 — sources only, never
 * executed during development; A05 runs it at unified isolated verification).
 *
 * Pins the one-switch swap through the REAL entry: `admissionRuns: true`
 * mounts the agent-runtime ledger registration between the storage owner and
 * the sessions row (agent_runs exists before the real binding/admission ports
 * can be queried), self-composes the delegation target side over the real
 * execution seam, and answers honestly BEFORE first bootstrap — no local
 * actor means the run scope is unresolved and every order is durably rejected
 * `execution_unavailable`, never a fake accept. The A1 default (switch off)
 * keeps the honest no-ledger shape: no runs slice, no delegation surface.
 */

describe('A2 runs-ledger composition (admissionRuns)', () => {
  it('inserts the runs registration between the owner and the sessions row', () => {
    const registrations = personalLocalRegistrations('/tmp/keeco.sqlite3', {
      admissionRuns: true
    });
    expect(registrations.map((registration) => registration.name)).toEqual([
      '@keeco/storage-sqlite',
      '@keeco/personal-local-runs',
      '@keeco/personal-local-sessions'
    ]);
  });

  it('keeps the A1 default exactly as before — no runs row appears', () => {
    const registrations = personalLocalRegistrations('/tmp/keeco.sqlite3');
    expect(registrations.map((registration) => registration.name)).toEqual([
      '@keeco/storage-sqlite',
      '@keeco/personal-local-sessions'
    ]);
  });
});

describe('A2 runs-ledger boot (real entry)', () => {
  let directory: string;
  const runtimes: PersonalLocalRuntime[] = [];

  afterAll(async () => {
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-a2-runs-'));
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

  /**
   * Host vault channel for the admissionRuns boot. The desktop host always
   * launches with one; its presence is what seals delegated runs `harness`
   * (pending until a driver acts) and composes the model-target slice this
   * vertical admits into. A bare host has neither.
   */
  const memoryVault = (): LocalHostKeyChannel => {
    const key = randomBytes(32);
    return {
      id: 'test-memory-vault',
      state: async () => 'available',
      current: async () => ({ keyId: 'test-key-1', key: new Uint8Array(key) }),
      historical: async () => null,
      close: async () => {}
    };
  };

  const boot = async (options: Parameters<typeof startPersonalLocal>[1] = {}) => {
    const config = await loadConfig(join(directory, 'local.yaml'));
    // SQLite is single-owner per dataRoot: every boot gets its own root (the
    // model-binding suite's pattern), so a second live host never collides
    // with the first one's storage registration.
    config.personal!.dataRoot = join(directory, `data-${runtimes.length}`);
    const runtime = await startPersonalLocal(config, options);
    runtimes.push(runtime);
    return runtime;
  };

  /**
   * Seed the host's OWN catalog (provider → model → manual route) and a
   * credential sealed through the SAME vault the host booted with. The
   * submission resolver composes on every host with vault + catalog and
   * refuses an EMPTY catalog at accept (`model_unavailable`); this vertical
   * admits real delegated work, so the target's model surface must exist —
   * exactly the production desktop shape. No wire is dialed: nothing in this
   * suite dispatches a model call.
   */
  const seedCatalog = async (runtime: PersonalLocalRuntime, tenantId: string): Promise<void> => {
    const catalog = runtime.runtime.context.personalLocalModelCatalog.catalog;
    const box = await runtime.secrets!.box();
    const sealed = new ProviderCredentialResolver(box).seal('a2-runs-wire-key');
    const providerId = newEntityId();
    const modelId = newEntityId();
    const provider = await catalog.createProvider({
      id: providerId,
      tenantId,
      providerKey: 'a2-runs-openai',
      name: 'A2 Runs Provider',
      baseUrl: 'http://127.0.0.1:9',
      credentialRef: sealed,
      rpmLimit: null,
      tpmLimit: null,
      spendLimitMicros: null,
      status: 'active',
      ownerUserId: null
    });
    expect(provider.outcome).toBe('created');
    const model = await catalog.createModel({
      id: modelId,
      tenantId,
      providerId,
      ownerUserId: null,
      modelId: 'a2-runs-model-1',
      legacyModelIds: [],
      upstreamModelId: 'a2-runs-upstream-1',
      upstreamModelName: null,
      baseModelName: null,
      name: { zh: 'A2 Runs Model 1' },
      modelVendor: null,
      modelTypes: ['chat'],
      modelFeatures: [],
      protocolCapabilities: null,
      webSearchEnabled: false,
      contextLength: null,
      maxOutputTokens: null,
      modelSource: null,
      pricing: null,
      status: 'enabled'
    });
    expect(model.outcome).toBe('created');
    const route = await catalog.createManualRoute({
      tenantId,
      modelCatalogId: modelId,
      providerId,
      upstreamModelId: 'a2-runs-upstream-1',
      priority: 100,
      weight: 100,
      complianceTags: [],
      protocolCapabilities: null,
      protocol: 'openai.chat',
      status: 'enabled'
    });
    expect(route.outcome).toBe('created');
  };

  const order = (overrides: Partial<DelegationOrderPayload> = {}): DelegationOrderPayload => ({
    taskPrompt: 'summarize the quarterly report',
    resultSchema: { type: 'object' },
    context: { taskPrompt: 'summarize the quarterly report', inputs: {} },
    authorityCeiling: null,
    hardDeadline: Date.now() + 60_000,
    budgetReference: 'resv-1',
    materials: null,
    materialsDigest: 'sha256:materials-1',
    sessionRef: 'sess_cloud_1',
    delegationRef: 'del_e1',
    ...overrides
  });
  const identity = (overrides: Partial<DelegationOrderIdentity> = {}): DelegationOrderIdentity => ({
    orderKey: 'delegation:del_e1',
    initiatorScope: 'cloud:tenant-9',
    initiatorSeq: 7,
    orderDigest: 'sha256:order-1',
    ...overrides
  });

  /** Drive one optimistic ledger step through the SAME store the host exposed. */
  const drive = async (runtime: PersonalLocalRuntime, runId: string, patch: DriverPatch) => {
    const run = await runtime.runs!.store.getRun(runId);
    if (!run) throw new Error(`run missing: ${runId}`);
    const next = await runtime.runs!.store.advanceDriver(
      runId,
      run.driverVersion,
      patch,
      new Date()
    );
    if (!next) throw new Error(`driver version conflict on ${runId}`);
    return next;
  };

  it('self-composes the delegation target over the real ledger, and stays honest pre-bootstrap', async () => {
    const runtime = await boot({ admissionRuns: true, hostKey: memoryVault() });
    expect(runtime.runs).toBeDefined();
    expect(runtime.delegationTarget).toBeDefined();

    // R16/R24 budget seam: this vertical runs the REAL composition, whose
    // admit verifies the sealed budgetReference BEFORE submit. The host's
    // ledger is therefore funded up front under the exact reference the
    // order carries — an unfunded reference is a durable `budget_unprepared`
    // reject by design, so this is the initiator-side precondition, never a
    // bypass (admission still re-reads the row by id and tenant).
    expect(
      await runtime.delegationTarget!.budget.reserve({
        id: 'resv-1',
        tenantId: 'tenant-no-actor-yet',
        bucket: 'delegation',
        limit: 10_000,
        amount: 100,
        windowMs: 3_600_000,
        requestId: 'delegation:del_e1'
      })
    ).toBe(true);

    // No local actor yet: the run scope is unresolved, so the lazy seam
    // refuses missing_service → the facade records a DURABLE rejection —
    // the designed channel, never a queued fake accept.
    const premature = await runtime.delegationTarget!.service.receiveOrder(
      'tenant-no-actor-yet',
      identity(),
      order()
    );
    expect(premature).toMatchObject({
      kind: 'rejected',
      receipt: { state: 'rejected', rejectReason: 'execution_unavailable' }
    });

    // First bootstrap resolves the scope; the SAME order shape is accepted
    // into the REAL ledger (a run row, pending until a driver acts).
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'a2-runs-test'
    });
    // The admitted order resolves its binding at accept: the host's own
    // catalog must name an executable model (provider + route + sealed
    // credential through the same vault), exactly like the desktop host.
    await seedCatalog(runtime, bootstrap.tenantId);
    // A distinct funded reservation under the bootstrap tenant: reservation
    // ids are globally unique, so tenant one's row can never fund this order.
    expect(
      await runtime.delegationTarget!.budget.reserve({
        id: 'resv-boot',
        tenantId: bootstrap.tenantId,
        bucket: 'delegation',
        limit: 10_000,
        amount: 100,
        windowMs: 3_600_000,
        requestId: 'delegation:del_e2'
      })
    ).toBe(true);
    const accepted = await runtime.delegationTarget!.service.receiveOrder(
      bootstrap.tenantId,
      // A distinct order key: the premature rejection durably occupies
      // del_e1 under ITS tenant, and this vertical must not lean on any
      // cross-tenant same-key edge.
      identity({ orderKey: 'delegation:del_e2', initiatorSeq: 8 }),
      order({ budgetReference: 'resv-boot' })
    );
    expect(accepted.kind).toBe('created');
    if (accepted.kind !== 'created') throw new Error('unreachable');
    expect(accepted.receipt.state).toBe('accepted');
    const runId = accepted.receipt.runId!;
    const run = await runtime.runs!.store.getRun(runId);
    expect(run?.status).toBe('pending');

    // R01 through the composition: replaying the same identity answers the
    // SAME run — the order key is the ledger idempotency key.
    const replay = await runtime.delegationTarget!.service.receiveOrder(
      bootstrap.tenantId,
      identity({ orderKey: 'delegation:del_e2', initiatorSeq: 8 }),
      order({ budgetReference: 'resv-boot' })
    );
    expect(replay).toMatchObject({ kind: 'receipt', receipt: { state: 'accepted', runId } });

    // The vertical settles through the real ledger: drive → converge →
    // completed receipt + parsed result inside the retention window.
    await drive(runtime, runId, { status: 'running' });
    const output = JSON.stringify({ summary: 'quarterly done', pages: 3 });
    await drive(runtime, runId, { status: 'succeeded', output });
    expect(await runtime.delegationTarget!.service.converge(bootstrap.tenantId, 10)).toEqual([
      { orderKey: 'delegation:del_e2', outcome: 'settled' }
    ]);
    expect(
      await runtime.delegationTarget!.service.readReceipt(bootstrap.tenantId, 'delegation:del_e2')
    ).toMatchObject({ state: 'completed' });
    expect(
      await runtime.delegationTarget!.service.readResult(bootstrap.tenantId, 'delegation:del_e2')
    ).toEqual({ summary: 'quarterly done', pages: 3 });
  });

  it('keeps the A1 default delegation-less and ledger-less', async () => {
    const runtime = await boot();
    expect(runtime.runs).toBeUndefined();
    expect(runtime.delegationTarget).toBeUndefined();
  });
});
