import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  InteractionAuthority,
  type BrowserDriverProvider
} from '@keeco/interaction-runtime';
import type { CloseReceipt, Observation, ProviderCapabilities } from '@keeco/interaction-contracts';
import { BrowserUseService, type RunContext } from '@keeco/browser-use';
import { FAKE_AUTHORITY_ACCOUNT, FakeAuthoritySource } from './helpers/browser-site.js';

/**
 * WP12 step 5 — the per-node capacity limit at the browser.open boundary.
 *
 * What must hold: the check happens at the earliest zero-side-effect point
 * (a refused open leaves no resource row and never touches the driver); the
 * counted statuses are exactly the provider-occupying set (closed and
 * unavailable rows free capacity, quarantined rows do NOT — a leaked session
 * must block new work, not buy it); releasing a resource admits the next
 * open; and WITHOUT a configured limit the behavior is the pre-step-5
 * unlimited one.
 *
 * The driver is a hermetic stub: capacity is a control-plane decision made
 * before any browser work, which is precisely what these cases prove.
 */

const capabilities: ProviderCapabilities = {
  protocolVersion: { major: 1, minor: 0 },
  providerId: 'deterministic',
  providerVersion: '0.1.0',
  surfaceKinds: ['web'],
  observationModes: ['dom'],
  actions: ['activate', 'set_text'],
  executionModes: ['foreground'],
  backgroundActions: [],
  viewTransports: [],
  fileTransfer: { download: false, upload: false },
  inputModalities: ['mouse', 'keyboard'],
  platform: { os: 'other', arch: 'other' },
  permissionStates: [],
  available: true
};

const observationOf = (resourceId: string): Observation =>
  ({
    observationId: newEntityId(),
    resourceId,
    activationId: newEntityId(),
    generation: 1,
    capturedAt: new Date().toISOString(),
    revision: 1,
    targetRef: 'frame:stub',
    parts: [
      {
        mode: 'dom',
        frameRef: 'frame:stub',
        url: 'https://site.test/',
        nodes: [{ ref: 'b1', role: 'button', name: 'go', actionable: true }],
        truncated: false
      }
    ],
    truncated: false
  }) as Observation;

/** Only the surface browser.open/stop really touch; nothing launches. */
function stubDriver(): BrowserDriverProvider & { opened: Set<string> } {
  const opened = new Set<string>();
  return {
    opened,
    describe: async () => capabilities,
    open: async (spec: Parameters<BrowserDriverProvider['open']>[0]) => {
      opened.add(spec.resourceId);
      return {
        binding: {
          resourceId: spec.resourceId,
          activationId: '00000000-0000-7000-8000-000000000000',
          generation: 1,
          nodeId: spec.nodeId,
          providerId: spec.providerId,
          providerVersion: spec.providerVersion
        },
        handleRef: `handle:${spec.resourceId}`
      };
    },
    close: async (
      binding: Parameters<BrowserDriverProvider['close']>[0],
      reason: CloseReceipt['reason']
    ): Promise<CloseReceipt> => {
      opened.delete(binding.resourceId);
      return {
        resourceId: binding.resourceId,
        activationId: binding.activationId,
        reason,
        cleanedUp: true,
        leftovers: []
      };
    },
    observe: async (binding: Parameters<BrowserDriverProvider['observe']>[0]) =>
      observationOf(binding.resourceId),
    noteBinding: () => undefined,
    registeredAttachRefs: () => [],
    sessionCount: () => opened.size
  } as unknown as BrowserDriverProvider & { opened: Set<string> };
}

const NODE = newEntityId();

function serviceOf(store: InMemoryInteractionStore, capacity?: { maxLive: number }) {
  return new BrowserUseService({
    store,
    provider: stubDriver(),
    authority: new InteractionAuthority({ source: new FakeAuthoritySource() }),
    node: { nodeId: NODE, authorityDomain: 'wp12-capacity-test' },
    ...(capacity ? { capacity } : {})
  });
}

const runContext = (): RunContext => ({
  runId: newEntityId(),
  accountId: FAKE_AUTHORITY_ACCOUNT,
  policyRevision: 'policy-cap',
  grantRef: 'grant-cap'
});

const openScope = () => ({
  scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
  context: runContext()
});

describe('WP12 step 5 capacity limit (browser.open boundary)', () => {
  it('refuses beyond the cap before any resource row or driver work, then admits after a release', async () => {
    const store = new InMemoryInteractionStore();
    const service = serviceOf(store, { maxLive: 1 });

    const first = await service.open(openScope());
    if (!first.opened) throw new Error(first.error.message);
    expect((await store.listResourcesByOwner(FAKE_AUTHORITY_ACCOUNT)).length).toBe(1);

    // The refused open: honest code, retry recovery, zero side effects.
    const refused = await service.open(openScope());
    expect(refused).toMatchObject({
      opened: false,
      error: { code: 'capacity_exceeded', recovery: 'retry' }
    });
    expect(refused.opened === false && refused.error.message).toContain('1/1');
    expect((await store.listResourcesByOwner(FAKE_AUTHORITY_ACCOUNT)).length).toBe(1);

    const stopped = await service.stop({
      resourceId: first.resourceId,
      reason: 'user_stop'
    });
    if ('error' in stopped) throw new Error(stopped.error.message);

    // Closed rows free capacity: the next open is admitted again.
    const third = await service.open(openScope());
    expect(third.opened).toBe(true);
    if (!third.opened) throw new Error(third.error.message);
    await service.stop({ resourceId: third.resourceId, reason: 'user_stop' });
  });

  it('counts quarantined rows against capacity — a leaked session must block new work', async () => {
    const store = new InMemoryInteractionStore();
    const service = serviceOf(store, { maxLive: 1 });
    const opened = await service.open(openScope());
    if (!opened.opened) throw new Error(opened.error.message);

    // Quarantine the only row directly through the store (the honest end
    // state of a failed cleanup): its driver session may literally still be
    // running, so it must still occupy the node's only slot.
    const quarantined = await store.getResource(opened.resourceId);
    if (!quarantined) throw new Error('resource row missing');
    const afterQuarantine = await store.transitionResource(
      quarantined.id,
      quarantined.version,
      { status: 'quarantined', statusReason: 'cleanup-leftovers:test' },
      new Date()
    );
    if (!afterQuarantine) throw new Error('quarantine transition lost the CAS');
    const refused = await service.open(openScope());
    expect(refused).toMatchObject({ opened: false, error: { code: 'capacity_exceeded' } });

    // Contrast: an unavailable row is proven off the node — capacity frees.
    const unavailable = await store.transitionResource(
      quarantined.id,
      afterQuarantine.version,
      { status: 'unavailable', statusReason: null },
      new Date()
    );
    if (!unavailable) throw new Error('unavailable transition lost the CAS');
    const admitted = await service.open(openScope());
    expect(admitted.opened).toBe(true);
    if (!admitted.opened) throw new Error(admitted.error.message);
    await service.stop({ resourceId: admitted.resourceId, reason: 'user_stop' });
  });

  it('unlimited when no capacity is configured (pre-step-5 behavior)', async () => {
    const store = new InMemoryInteractionStore();
    const service = serviceOf(store);
    for (let i = 0; i < 3; i += 1) {
      const result = await service.open(openScope());
      expect(result.opened).toBe(true);
      if (!result.opened) throw new Error(result.error.message);
      await service.stop({ resourceId: result.resourceId, reason: 'user_stop' });
    }
  });
});
