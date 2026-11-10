import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import type { RunRecord, RunStore, ExecutionBinding } from '@keeco/agent-runtime';
import { InMemoryInteractionStore } from '@keeco/interaction-runtime';
import { BrowserHumanPort, ProviderRegistry } from '@keeco/browser-use';
import { defineBrowserUsePlugin, businessWebTools } from '@keeco/plugins/builtin/browser';
import {
  ActiveBrowserResources,
  createArtifactOwnedAttachmentPort,
  createBrowserToolInvoker,
  createLedgerAuthoritySource,
  type InteractionIdentityDirectory
} from '../../apps/api/src/interaction-compose.js';
import { mkLaunchRoot, rmLaunchRoot, siteDevService, startSite } from './helpers/browser-site.js';

/**
 * WP07 slice A composition acceptance: the REAL plugin assembly
 * (defineBrowserUsePlugin over the pinned Chromium driver) driven through the
 * production adapters (ledger authority source + artifact-plane attachments +
 * per-run active-resource pointer) the composition root installs. This is the
 * closest unit-level stand-in for the app.ts wiring: same deps, same adapters,
 * without booting the whole platform (that end-to-end run is the WP07
 * acceptance script's job).
 */

const chromiumReady = existsSync(chromium.executablePath());
// Distinct id spaces (AGENTS.md accountId 边界): ACCOUNT is the authoritative
// identity_accounts id the interaction domain keys on; OWNER_USER is the
// legacy identity_users id the run principal carries and the artifact plane
// attributes to. The directory below is the only conversion point.
const ACCOUNT = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8493';
const OWNER_USER = '0192f6a1-9d3e-7c5b-8a2c-4d5e6f7a7777';
const directory: InteractionIdentityDirectory = {
  kind: 'account',
  subjectOfAuthentication: async () => null,
  subjectOfUser: async (userId) => (userId === OWNER_USER ? ACCOUNT : null),
  ownerContextOfSubject: async (accountId) =>
    accountId === ACCOUNT ? { userId: OWNER_USER, tenantId: 'tenant' } : null
};

/** Mutable ledger fake: one run whose status the tests flip. */
function ledgerWithRun() {
  const binding = { bindingId: 'binding-1' } as ExecutionBinding;
  const run = {
    id: newEntityId(),
    tenantId: newEntityId(),
    workspaceId: newEntityId(),
    idempotencyKey: 'key',
    idempotencyDigest: 'digest',
    binding,
    authority: 'harness',
    status: 'running',
    input: {
      principal: {
        tenantId: 'tenant',
        workspaceId: 'workspace',
        subject: { kind: 'user', id: OWNER_USER },
        source: 'http-session',
        delegatedBy: null
      },
      prompt: 'browse',
      tools: []
    },
    output: null,
    failure: null,
    budget: { maxCalls: 10, maxAttemptsPerCall: null, runDeadlineMs: null },
    usage: { callsCreated: 0, attemptsCreated: 0 },
    leaseGeneration: 1,
    barrier: { active: false, reason: null, targetCheckpointId: null },
    driverState: null,
    driverVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date()
  } as unknown as RunRecord;
  const store: Pick<RunStore, 'getRun' | 'revalidateSessionRun'> = {
    getRun: async (runId) => (runId === run.id ? run : null),
    revalidateSessionRun: async () => ({ ok: true })
  };
  return {
    run,
    store,
    /** A status transition is a ledger write: updated_at moves with it (the
     *  production epoch derives from the row, so revocation must move it). */
    setStatus(status: RunRecord['status']) {
      run.status = status;
      run.updatedAt = new Date(Date.now() + 1);
    }
  };
}

describe.skipIf(!chromiumReady)('WP07 slice A: production composition over a real browser', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  let launchRoot: string;

  beforeAll(async () => {
    site = await startSite();
    launchRoot = await mkLaunchRoot();
  });

  afterAll(async () => {
    await rmLaunchRoot(launchRoot);
    await site.close();
  });

  it('executes and verifies a reusable contract against an isolated real page', async () => {
    const ledger = ledgerWithRun();
    const store = new InMemoryInteractionStore();
    const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
    const plugin = await defineBrowserUsePlugin(
      {
        store,
        authoritySource: createLedgerAuthoritySource({ runStore: ledger.store, directory }),
        launchRoot,
        attachments: createArtifactOwnedAttachmentPort({ artifacts, identity: directory }),
        devServices: [siteDevService(site.baseUrl)],
        node: { nodeId: newEntityId(), authorityDomain: 'business-test' },
        launch: { headless: true, closeTimeoutMs: 5000 },
        leaseTtlMs: 60000
      },
      new ProviderRegistry()
    );
    const calls: string[] = [];
    let revoked = false;
    const invocationIds = new Map<string, string>();
    const invoke = createBrowserToolInvoker({
      invoke: plugin.invoke,
      activeResources: new ActiveBrowserResources(),
      directory,
      permissions: {
        assertCall: async (_run, id) => {
          calls.push(id);
          if (revoked) throw new Error('revoked');
          return {
            capability: id,
            title: id,
            executorKey: 'isolated-browser-test',
            scope: { kind: 'resources', contextIds: [ACCOUNT] },
            scopeLabel: 'isolated test',
            canRemember: false
          };
        }
      },
      invocationIdFor: async ({ callId }) => {
        if (!invocationIds.has(callId)) invocationIds.set(callId, newEntityId());
        return invocationIds.get(callId)!;
      }
    });
    try {
      expect(await invoke('browser.open', { url: `${site.baseUrl}/` }, ledger.run)).toMatchObject({
        opened: true
      });
      const tool = businessWebTools(invoke).find((tool) => tool.id === 'business_web_step')!;
      const contract = {
        schema: 'keeco.business-web/v1',
        name: '填写姓名',
        goal: '设置姓名并核验字段',
        entryUrl: `${site.baseUrl}/`,
        parameters: [{ name: 'name', description: '姓名' }],
        steps: [
          {
            kind: 'fill',
            key: 'name',
            title: '填写姓名',
            target: { role: 'textbox', name: '姓名' },
            value: { source: 'parameter', name: 'name' },
            after: [
              {
                target: { role: 'textbox', name: '姓名' },
                value: { source: 'parameter', name: 'name' }
              }
            ]
          }
        ]
      };
      for (const name of ['张三', '李四']) {
        const result = await tool.run(
          { contract, inputs: { name }, step: 'name' },
          ledger.run,
          undefined,
          { callId: `fill-${name}` }
        );
        expect(result).toMatchObject({ status: 'verified', receipt: { execution: 'completed' } });
      }
      expect(calls).toContain('browser.act');
      revoked = true;
      expect(
        await tool.run(
          { contract, inputs: { name: '未授权' }, step: 'name' },
          ledger.run,
          undefined,
          { callId: 'revoked' }
        )
      ).toMatchObject({ status: 'blocked', retryAction: false });
      const operations = await store.listOperations({
        resourceId: String((await store.listResourcesByTenant(ledger.run.tenantId))[0]!.id)
      });
      expect(operations.filter((operation) => operation.kind === 'action')).toHaveLength(2);
    } finally {
      await plugin.close();
    }
  });

  it('drives browser.* through the plugin + adapters: open → observe → revocation → close', async () => {
    const ledger = ledgerWithRun();
    const store = new InMemoryInteractionStore();
    const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
    const plugin = await defineBrowserUsePlugin(
      {
        store,
        authoritySource: createLedgerAuthoritySource({ runStore: ledger.store, directory }),
        launchRoot,
        attachments: createArtifactOwnedAttachmentPort({ artifacts, identity: directory }),
        devServices: [siteDevService(site.baseUrl)],
        node: { nodeId: 'node-compose-test', authorityDomain: 'compose-test' },
        launch: { headless: true, closeTimeoutMs: 5_000 },
        leaseTtlMs: 60_000
      },
      new ProviderRegistry()
    );
    expect(plugin.providerId).toBe('playwright');
    expect(plugin.provider).toBeDefined();

    const active = new ActiveBrowserResources();
    const invoker = createBrowserToolInvoker({
      invoke: plugin.invoke,
      activeResources: active,
      directory
    });

    // Tool call without a session-mapped resource pointer refuses honestly.
    await expect(invoker('browser.observe', {}, ledger.run)).rejects.toThrow(
      /browser_resource_required/
    );

    const opened = (await invoker(
      'browser.open',
      { url: `${site.baseUrl}/` },
      ledger.run
    )) as Record<string, unknown>;
    expect(opened['opened']).toBe(true);
    const resourceId = opened['resourceId'] as string;
    expect(active.resourceIdFor(ledger.run.id)).toBe(resourceId);

    const observed = (await invoker('browser.observe', { modes: ['dom'] }, ledger.run)) as Record<
      string,
      unknown
    >;
    expect(observed['observationId']).toBeDefined();
    expect(observed['revision']).toBeGreaterThan(0);

    // Authority revocation (run settles) refuses the NEXT call at the
    // authority boundary — the browser stays owned by the store, and the
    // refusal is the domain answer, not an executor crash.
    ledger.setStatus('succeeded');
    const refused = (await invoker('browser.observe', { modes: ['dom'] }, ledger.run)) as Record<
      string,
      unknown
    >;
    expect(refused['error']).toMatchObject({ code: 'authorization_revoked' });

    // Close still works through the store owner path (stop is store-driven,
    // not run-driven): pointer cleared, launch root cleaned.
    ledger.setStatus('running');
    const closed = (await invoker('browser.close', { reason: 'test done' }, ledger.run)) as Record<
      string,
      unknown
    >;
    expect(closed['closed']).toBe(true);
    expect(active.resourceIdFor(ledger.run.id)).toBeUndefined();
  });

  it('BrowserHumanPort over the composed provider reports live view facts for the resource', async () => {
    const ledger = ledgerWithRun();
    const store = new InMemoryInteractionStore();
    const plugin = await defineBrowserUsePlugin(
      {
        store,
        authoritySource: createLedgerAuthoritySource({ runStore: ledger.store, directory }),
        launchRoot,
        attachments: createArtifactOwnedAttachmentPort({
          artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
          identity: directory
        }),
        devServices: [siteDevService(site.baseUrl)],
        node: { nodeId: 'node-compose-test', authorityDomain: 'compose-test' }
      },
      new ProviderRegistry()
    );
    const human = new BrowserHumanPort({ store, provider: plugin.provider });

    // Before any session: unavailable with the precise reason, no transports.
    const before = await human.viewFacts('res-none', ACCOUNT);
    expect(before.available).toBe(false);
    expect(before.viewTransports).toEqual([]);

    const active = new ActiveBrowserResources();
    const invoker = createBrowserToolInvoker({
      invoke: plugin.invoke,
      activeResources: active,
      directory
    });
    const opened = (await invoker(
      'browser.open',
      { url: `${site.baseUrl}/` },
      ledger.run
    )) as Record<string, unknown>;
    const resourceId = opened['resourceId'] as string;

    const facts = await human.viewFacts(resourceId, ACCOUNT);
    expect(facts.available).toBe(true);
    expect(facts.viewTransports).toEqual(['cdp-screencast']);
    expect(human.currentTransformRevision(resourceId)).not.toBeNull();

    await invoker('browser.close', {}, ledger.run);
  });

  it('plugin.close() disposes sessions still open at host shutdown (graceful-exit orphan guard)', async () => {
    const ledger = ledgerWithRun();
    const store = new InMemoryInteractionStore();
    const plugin = await defineBrowserUsePlugin(
      {
        store,
        authoritySource: createLedgerAuthoritySource({ runStore: ledger.store, directory }),
        launchRoot,
        attachments: createArtifactOwnedAttachmentPort({
          artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
          identity: directory
        }),
        devServices: [siteDevService(site.baseUrl)],
        node: { nodeId: 'node-compose-test', authorityDomain: 'compose-test' },
        launch: { headless: true, closeTimeoutMs: 5_000 }
      },
      new ProviderRegistry()
    );
    const invoker = createBrowserToolInvoker({
      invoke: plugin.invoke,
      activeResources: new ActiveBrowserResources(),
      directory
    });
    // Leave the resource OPEN — shutdown arrives while browsers are live.
    const opened = (await invoker(
      'browser.open',
      { url: `${site.baseUrl}/` },
      ledger.run
    )) as Record<string, unknown>;
    expect(opened['opened']).toBe(true);
    expect(plugin.provider.sessionCount()).toBe(1);

    const disposal = await plugin.close();
    expect(disposal).toEqual({ disposed: 1, leftovers: 0 });
    expect(plugin.provider.sessionCount()).toBe(0);
    // Disposal is idempotent — a second close (e.g. repeated onClose hooks) is safe.
    expect(await plugin.close()).toEqual(disposal);
    expect(plugin.provider.sessionCount()).toBe(0);
  });
});
