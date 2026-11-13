import { describe, expect, it } from 'vitest';
import {
  InMemoryInteractionStore,
  LeaseManager,
  ResourceManager
} from '@keeco/interaction-runtime';
import { DeterministicProvider } from './helpers/deterministic.js';
import { desktopSurfaceKey, makeSpec, testScope } from './helpers/fixtures.js';

/**
 * WP03 step 1 — resource lifecycle (§9.1, A03/A20):
 * requested → provisioning → ready ↔ active → draining → closed, plus the
 * failure lanes (unavailable, quarantined). One current activation at any
 * time; the SAME activation survives across turns/leases (browser
 * continuity, A03); a host-relaunch on the same resource is a new
 * generation.
 */
describe('WP03 resource lifecycle', () => {
  async function setup() {
    const store = new InMemoryInteractionStore();
    const provider = new DeterministicProvider();
    const resources = new ResourceManager({ store, provider });
    const leases = new LeaseManager({ store });
    return { store, provider, resources, leases };
  }

  it('walks requested → provisioning → ready with one current activation', async () => {
    const { resources, store } = await setup();
    const result = await resources.provision({
      scope: testScope(),
      ownerSubjectId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
      spec: makeSpec(),
      exclusivityKey: null
    });
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.resource.status).toBe('ready');
    expect(result.activation.generation).toBe(1);
    expect(result.binding.activationId).toBe(result.activation.id);
    expect((await store.currentActivation(result.resource.id))?.id).toBe(result.activation.id);
  });

  it('is idempotent by resourceId: second provision is a duplicate, provider untouched', async () => {
    const { provider, resources } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const first = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    expect(first.status).toBe('ready');
    const second = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    expect(second.status).toBe('duplicate');
    expect(provider.openCalls).toBe(1);
  });

  it('keeps ONE activation across two turns (A03 browser continuity)', async () => {
    const { leases, resources, store } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    const resourceId = provisioned.resource.id;

    const turn1 = await leases.acquire({
      resourceId,
      holder: { kind: 'run', runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192' },
      ttlMs: 60_000
    });
    if ('refused' in turn1) throw new Error(`turn1 refused: ${turn1.refused}`);
    const released = await leases.release({ leaseId: turn1.id, expectedFence: turn1.fence });
    expect(released).toBe(true);

    const turn2 = await leases.acquire({
      resourceId,
      holder: { kind: 'run', runId: '0192f6a1-2b3c-7d4e-ab3d-5e6f7a81923a' },
      ttlMs: 60_000
    });
    if ('refused' in turn2) throw new Error(`turn2 refused: ${turn2.refused}`);
    // Same activation, same generation — the browser instance is the
    // continuity; leases are just control epochs over it.
    const activation = await store.currentActivation(resourceId);
    expect(activation?.id).toBe(provisioned.activation.id);
    expect(activation?.generation).toBe(1);
    expect(turn2.activationId).toBe(provisioned.activation.id);
  });

  it('a host-relaunch on the same resource starts activation generation 2', async () => {
    const { resources, store } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    // Host instance dies without closing the resource row (crash, not user close).
    await store.updateActivationStatus(provisioned.activation.id, 'failed', new Date());
    const relaunched = await store.startActivation({
      activationId: '0192f6a1-2b3c-7d4e-bb3d-5e6f7a81923a',
      resourceId: provisioned.resource.id,
      now: new Date()
    });
    expect(relaunched.outcome).toBe('started');
    if (relaunched.outcome !== 'started') return;
    expect(relaunched.activation.generation).toBe(2);
    expect(relaunched.activation.id).not.toBe(provisioned.activation.id);
  });

  it('refuses a second activation while one is current', async () => {
    const { resources, store } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    const second = await store.startActivation({
      activationId: '0192f6a1-2b3c-7d4e-bb3d-5e6f7a81923a',
      resourceId: provisioned.resource.id,
      now: new Date()
    });
    expect(second).toEqual({ outcome: 'refused', reason: 'activation-open' });
  });

  it('quarantines on provider.open failure with the activation failed', async () => {
    const { provider, resources, store } = await setup();
    provider.failOpen = 'no signing identity';
    const result = await resources.provision({
      scope: testScope(),
      ownerSubjectId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
      spec: makeSpec(),
      exclusivityKey: null
    });
    expect(result.status).toBe('quarantined');
    if (result.status !== 'quarantined') return;
    expect(result.reason).toContain('provider-open-failed');
    const after = await store.getResource(result.resource.id);
    expect(after?.status).toBe('quarantined');
    expect(after?.statusReason).toContain('provider-open-failed');
    // A quarantined resource grants nothing.
    const refused = await new LeaseManager({ store }).acquire({
      resourceId: result.resource.id,
      holder: { kind: 'run', runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192' },
      ttlMs: 1000
    });
    expect(refused).toEqual({ refused: 'resource-quarantined' });
  });

  it('closes cleanly: draining → closed, activation closed, provider asked to clean up', async () => {
    const { provider, resources, store } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    const closed = await resources.close({
      resourceId: provisioned.resource.id,
      reason: 'user_stop'
    });
    expect(closed.status).toBe('closed');
    expect(provider.closeCalls).toBe(1);
    expect((await store.getResource(provisioned.resource.id))?.status).toBe('closed');
    expect(await store.currentActivation(provisioned.resource.id)).toBeNull();
  });

  it.each(['clean', 'leftovers'] as const)(
    'closes an unavailable activation only after provider cleanup: %s',
    async (cleanup) => {
      const { provider, resources, store } = await setup();
      const spec = makeSpec();
      const provisioned = await resources.provision({
        scope: testScope(),
        ownerSubjectId: spec.nodeId,
        spec,
        exclusivityKey: null
      });
      if (provisioned.status !== 'ready') throw new Error('provision failed');
      await store.transitionResource(
        provisioned.resource.id,
        provisioned.resource.version,
        { status: 'unavailable', statusReason: 'local_host_restarted' },
        new Date()
      );
      if (cleanup === 'leftovers')
        provider.closeScript = { behavior: 'leftovers', refs: ['chrome:1234'] };
      const result = await resources.close({
        resourceId: provisioned.resource.id,
        reason: 'user_stop'
      });
      expect(provider.closeCalls).toBe(1);
      expect(result.status).toBe(cleanup === 'clean' ? 'closed' : 'quarantined');
      expect((await store.getResource(provisioned.resource.id))?.status).toBe(result.status);
    }
  );

  it('cleanup leftovers quarantine the resource instead of freeing it (A20)', async () => {
    const { provider, resources, store } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    provider.closeScript = { behavior: 'leftovers', refs: ['chrome:1234'] };
    const closed = await resources.close({ resourceId: provisioned.resource.id, reason: 'drain' });
    expect(closed.status).toBe('quarantined');
    if (closed.status !== 'quarantined') return;
    expect(closed.leftovers).toEqual([
      expect.objectContaining({ kind: 'process', ref: 'chrome:1234' })
    ]);
    expect((await store.getResource(provisioned.resource.id))?.status).toBe('quarantined');
  });

  it('provider.close throwing also quarantines (A20, no silent free)', async () => {
    const { provider, resources } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    provider.closeScript = { behavior: 'throw' };
    const closed = await resources.close({ resourceId: provisioned.resource.id, reason: 'error' });
    expect(closed.status).toBe('quarantined');
  });

  it('records monotonic resource events for the audit journal', async () => {
    const { resources, store } = await setup();
    const scope = testScope();
    const spec = makeSpec();
    const provisioned = await resources.provision({
      scope,
      ownerSubjectId: spec.nodeId,
      spec,
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    await resources.close({ resourceId: provisioned.resource.id, reason: 'user_stop' });
    const events = await store.listResourceEvents(provisioned.resource.id);
    const types = events.map((event) => event.type);
    expect(types).toContain('resource.requested');
    expect(types).toContain('resource.ready');
    expect(types).toContain('resource.closed');
    const seqs = events.map((event) => event.seq);
    expect([...seqs].sort((a, b) => b - a)).toEqual(seqs);
  });

  it('desktop-class resources carry their surface key, isolated ones null', async () => {
    const { resources, store } = await setup();
    const scope = testScope();
    const nodeId = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192';
    const isolated = await resources.provision({
      scope,
      ownerSubjectId: nodeId,
      spec: makeSpec({ launchMode: 'isolated' }),
      exclusivityKey: null
    });
    const desktop = await resources.provision({
      scope,
      ownerSubjectId: nodeId,
      spec: makeSpec({ kind: 'computer' }),
      exclusivityKey: desktopSurfaceKey(nodeId)
    });
    if (isolated.status !== 'ready' || desktop.status !== 'ready')
      throw new Error('provision failed');
    expect((await store.getResource(isolated.resource.id))?.exclusivityKey).toBeNull();
    expect((await store.getResource(desktop.resource.id))?.exclusivityKey).toBe(
      `desktop:${nodeId}:os-session-1:desktop-0`
    );
  });
});
