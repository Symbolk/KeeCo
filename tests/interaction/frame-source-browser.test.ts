import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import type { RunRecord, RunStore, ExecutionBinding } from '@keeco/agent-runtime';
import { InMemoryInteractionStore, LeaseManager } from '@keeco/interaction-runtime';
import { FrameHub, ClientPortService, ControlChannel, ViewGateway } from '@keeco/interaction-view';
import { BrowserFrameSource, BrowserHumanPort, ProviderRegistry } from '@keeco/browser-use';
import { defineBrowserUsePlugin } from '@keeco/plugins/browser';
import {
  ActiveBrowserResources,
  createArtifactOwnedAttachmentPort,
  createBrowserToolInvoker,
  canResumeInteractionRun,
  createLedgerAuthoritySource,
  type InteractionIdentityDirectory
} from '../../apps/api/src/interaction-compose.js';
import { mkLaunchRoot, rmLaunchRoot, siteDevService, startSite } from './helpers/browser-site.js';

/**
 * WP07 slice B end-to-end acceptance: REAL Chromium CDP screencast frames
 * flow through the full production stack — the composed plugin (pinned
 * driver), the BrowserFrameSource capture runner (gate + owner-attributed
 * artifact writes + transform derivation) — into a REAL FrameHub ring, with
 * bytes resolvable through the real artifact adapter. Mutations are driven
 * through the production tool invoker (the same adapters app.ts installs);
 * only the HTTP/gateway shell is absent (that is the WP07 acceptance
 * script's slice).
 */

const chromiumReady = existsSync(chromium.executablePath());
// Distinct id spaces (AGENTS.md accountId 边界): ACCOUNT is the authoritative
// account; OWNER_USER is the legacy subject the run principal carries.
const ACCOUNT = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8493';
const OWNER_USER = '0192f6a1-8e17-7b3c-4d9a-2f8e6c1b5a7d';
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
      sessionContext: {
        sessionId: newEntityId(),
        policyRevision: 1,
        digest: 'test',
        sourceInputSeq: 1,
        sections: []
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
    setStatus(status: RunRecord['status']) {
      run.status = status;
      run.updatedAt = new Date(Date.now() + 1);
    }
  };
}

/** Find one node ref by role+name in a DOM observation part. */
function findNode(
  observation: {
    parts: Array<{ mode: string; nodes: Array<{ role: string; name: string; ref: string }> }>;
  },
  role: string,
  name: string
): { ref: string } | undefined {
  for (const part of observation.parts) {
    if (part.mode !== 'dom') continue;
    for (const node of part.nodes) {
      if (node.role === role && node.name === name) return { ref: node.ref };
    }
  }
  return undefined;
}

async function until(condition: () => boolean, timeoutMs = 10_000, what: string): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe.skipIf(!chromiumReady)('WP07 slice B: CDP screencast frames into a real FrameHub', () => {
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

  it('open → frames flow gated+attributed into the ring; mutations move it; close stops it', async () => {
    const ledger = ledgerWithRun();
    const store = new InMemoryInteractionStore();
    const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
    const attachments = createArtifactOwnedAttachmentPort({ artifacts, identity: directory });
    const plugin = await defineBrowserUsePlugin(
      {
        store,
        authoritySource: createLedgerAuthoritySource({ runStore: ledger.store, directory }),
        launchRoot,
        attachments,
        devServices: [siteDevService(site.baseUrl)],
        node: { nodeId: 'node-frames-test', authorityDomain: 'frames-test' },
        launch: { headless: true, closeTimeoutMs: 5_000 }
      },
      new ProviderRegistry()
    );

    // The frame source starts BEFORE the first session, exactly like app.ts.
    const hub = new FrameHub();
    const ingestTimes: number[] = [];
    const source = new BrowserFrameSource(
      { store, provider: plugin.provider, attachments, minFrameIntervalMs: 150 },
      (resourceId, frame) => {
        ingestTimes.push(Date.now());
        hub.ingest(resourceId, frame);
      }
    );
    source.start();

    const active = new ActiveBrowserResources();
    const invoker = createBrowserToolInvoker({
      invoke: plugin.invoke,
      activeResources: active,
      directory
    });

    // -- open: the first paint reaches the ring --------------------------------
    const opened = (await invoker(
      'browser.open',
      { url: `${site.baseUrl}/` },
      ledger.run
    )) as Record<string, unknown>;
    expect(opened['opened']).toBe(true);
    const resourceId = opened['resourceId'] as string;

    await until(() => (hub.ring(resourceId)?.latest() ?? null) !== null, 10_000, 'first frame');
    const first = hub.ring(resourceId)!.latest()!;
    expect(first.mimeType).toBe('image/png');
    expect(first.frameRef).toMatch(new RegExp(`^cdp:${resourceId}:\\d+$`));
    expect(first.revision).toBeGreaterThan(0);
    // An iframe attaching can advance content while preserving the page's coordinate system.
    expect(first.transform.transformRevision).toBeGreaterThan(0);
    expect(first.transform.transformRevision).toBeLessThanOrEqual(first.revision);
    await until(
      () =>
        hub.ring(resourceId)?.latest()?.transform.transformRevision ===
        plugin.provider.transformRevision?.(resourceId),
      10_000,
      'frame carrying the live input transform'
    );
    expect(first.transform.scale).toBeGreaterThan(0);
    expect(first.transform.capturedWidthPx).toBeGreaterThan(0);
    expect(first.transform.logicalWidth).toBeGreaterThan(0);

    // The frame bytes resolve through the real owner-scoped attachment port.
    const openedAttachment = await attachments.open({
      attachmentId: first.dataRef,
      asSubjectId: ACCOUNT
    });
    expect('refused' in openedAttachment).toBe(false);
    if (!('refused' in openedAttachment)) {
      const bytes = Buffer.from(openedAttachment.bytes);
      expect(bytes.length).toBe(first.byteSize);
      expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    }

    // -- mutations: DOM change keeps the ring moving, gated ≥ interval --------
    const frameIdAfterFirst = first.frameId;
    for (let i = 0; i < 5; i += 1) {
      const observed = (await invoker('browser.observe', { modes: ['dom'] }, ledger.run)) as Record<
        string,
        unknown
      >;
      const field = findNode(observed as never, 'textbox', '姓名');
      expect(field).toBeDefined();
      const acted = (await invoker(
        'browser.act',
        {
          invocationId: newEntityId(),
          action: {
            kind: 'set_text',
            target: {
              observationId: observed['observationId'] as string,
              targetRef: field!.ref,
              revision: observed['revision'] as number
            },
            text: `keeco-frame-${i}`,
            mode: 'replace'
          }
        },
        ledger.run
      )) as Record<string, unknown>;
      expect(acted['error']).toBeUndefined();
      expect(acted['withheld']).toBeUndefined();
    }
    await until(
      () => (hub.ring(resourceId)?.latest()?.frameId ?? 0) > frameIdAfterFirst + 1,
      10_000,
      'mutation-driven frames'
    );

    // The gate: consecutive INGESTED frames never land closer than the
    // interval (dropped captures leave no trace, by design).
    for (let i = 1; i < ingestTimes.length; i += 1) {
      expect(ingestTimes[i]! - ingestTimes[i - 1]!).toBeGreaterThanOrEqual(140);
    }

    // A second workspace tab becomes the model's default. Handing the first
    // one back must route the next tool there and reject the other's old input.
    const second = (await invoker(
      'browser.open',
      { url: site.baseUrl + '/detail' },
      ledger.run
    )) as { opened: boolean; resourceId: string };
    expect(second.opened).toBe(true);
    try {
      const other = (await invoker('browser.observe', { modes: ['dom'] }, ledger.run)) as {
        observationId: string;
        revision: number;
      };
      expect(await invoker('browser.read', {}, ledger.run)).toMatchObject({
        text: expect.stringContaining('Details')
      });
      const human = new BrowserHumanPort({ store, provider: plugin.provider });
      const controls = new ClientPortService({
        store,
        leases: new LeaseManager({ store }),
        gateway: new ViewGateway(),
        control: new ControlChannel(store, human, human),
        subjectId: ACCOUNT,
        context: {
          viewFacts: (id, subject) => human.viewFacts(id, subject),
          observeFresh: (id) => human.observeFresh(id),
          canResumeRun: (id) =>
            canResumeInteractionRun(ledger.store, directory, id, ACCOUNT, active)
        }
      });
      await controls.takeover(resourceId);
      expect((await controls.resume(resourceId)).regrantedLeaseId).toBeTruthy();
      expect(await invoker('browser.read', {}, ledger.run)).toMatchObject({
        text: expect.stringContaining('姓名')
      });
      const stale = await invoker(
        'browser.act',
        {
          invocationId: newEntityId(),
          action: {
            kind: 'pointer',
            action: 'click',
            frameRef: 'other-tab',
            x: 10,
            y: 10,
            target: {
              observationId: other.observationId,
              revision: other.revision,
              targetRef: 'dom:any'
            },
            transformRevision: plugin.provider.transformRevision!(resourceId)
          }
        },
        ledger.run
      );
      expect(stale).toMatchObject({
        receipt: { execution: 'rejected', effect: 'none', errorCode: 'observation_stale' }
      });
    } finally {
      await plugin.service.stop({ resourceId: second.resourceId, reason: 'model_stop' });
    }

    // -- close: the cast detaches and the ring goes still ----------------------
    const closed = (await invoker(
      'browser.close',
      { reason: 'frames verified' },
      ledger.run
    )) as Record<string, unknown>;
    expect(closed['closed']).toBe(true);
    const lastFrameId = hub.ring(resourceId)!.latest()!.frameId;
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(hub.ring(resourceId)!.latest()!.frameId).toBe(lastFrameId);
    // The ring survives close: a reconnecting viewer still resumes (A27) even
    // though no new frames can arrive from a disposed browser.
    expect(hub.ring(resourceId)!.latest()).not.toBeNull();

    await source.stop();
  });
});
