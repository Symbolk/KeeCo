import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import { InMemoryInteractionStore } from '@keeco/interaction-runtime';
import { BrowserFrameSource, type ScreencastCapableProvider } from '@keeco/browser-use';
import type {
  ScreencastCapture,
  ScreencastHandle,
  SessionChange
} from '@keeco/browser-use-playwright';
import {
  FrameHub,
  ViewGateway,
  ViewLaneSession,
  type ControlChannel,
  type LaneSink,
  type ScreenFrame
} from '@keeco/interaction-view';
import {
  createArtifactOwnedAttachmentPort,
  type InteractionIdentityDirectory
} from '../../apps/api/src/interaction-compose.js';

/**
 * WP07 slice B unit acceptance for the BrowserFrameSource capture runner —
 * the logic that rate-gates captures, attributes them to the resource owner
 * through the real artifact adapter, derives the coordinate transform and
 * feeds FrameHub.ingest. The DRIVER side (real CDP bytes into a real ring) is
 * frame-source-browser.test.ts; here a fake provider makes the lifecycle
 * races (started→stopped, stop-vs-attach) deterministic.
 */

const ACCOUNT = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8493';
// Distinct id spaces (AGENTS.md accountId 边界): ACCOUNT is the authoritative
// account; OWNER_USER is its legacy owner user for artifact attribution.
const OWNER_USER = '0192f6a1-4c8a-7d2e-9f1b-6a5b4c3d2e1f';
const directory: InteractionIdentityDirectory = {
  kind: 'account',
  subjectOfAuthentication: async () => null,
  subjectOfUser: async (userId) => (userId === OWNER_USER ? ACCOUNT : null),
  ownerContextOfSubject: async (accountId) =>
    accountId === ACCOUNT ? { userId: OWNER_USER, tenantId: 'tenant' } : null
};

/** Minimal JPEG: SOI + SOF0 carrying the frame dimensions (header parse only). */
function jpegBytes(width: number, height: number): Buffer {
  const frame = Buffer.alloc(14);
  frame[0] = 0xff;
  frame[1] = 0xd8;
  frame[2] = 0xff;
  frame[3] = 0xc0;
  frame.writeUInt16BE(11, 4);
  frame[6] = 8;
  frame.writeUInt16BE(height, 7);
  frame.writeUInt16BE(width, 9);
  frame[11] = 1;
  return frame;
}

function captureOf(
  width: number,
  height: number,
  deviceWidth: number,
  deviceHeight: number
): ScreencastCapture {
  const bytes = jpegBytes(width, height);
  return {
    bytes: new Uint8Array(bytes),
    mimeType: 'image/jpeg',
    byteSize: bytes.length,
    digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    capturedAt: new Date().toISOString(),
    deviceWidth,
    deviceHeight
  };
}

/**
 * Fake driver surface. `startScreencast` validates the session BEFORE the
 * (optional) attach delay and still returns a handle afterwards — modelling
 * the real race where close() disposes the session while the CDP setup is in
 * flight, so the frame source's slot-identity check is what catches it.
 */
class FakeScreencastProvider implements ScreencastCapableProvider {
  readonly sessions = new Set<string>();
  /** Resource ids whose cast handle was stopped (the leak detector). */
  readonly stoppedCasts: string[] = [];
  /** Resource ids whose attach completed with a live handle. */
  readonly attached: string[] = [];
  private readonly listeners = new Set<(change: SessionChange) => void>();
  private readonly captures = new Map<string, (c: ScreencastCapture) => void>();
  private readonly revisions = new Map<string, number>();
  attachDelayMs = 0;
  /** Remaining startScreencast attempts to REFUSE with the mid-navigation
   * CDP error before succeeding (the run-6 crash shape, made deterministic). */
  readonly screencastFailures = new Map<string, number>();

  emit(change: SessionChange): void {
    for (const listener of [...this.listeners]) listener(change);
  }

  onSessionChange(listener: (change: SessionChange) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async startScreencast(
    resourceId: string,
    onCapture: (c: ScreencastCapture) => void
  ): Promise<ScreencastHandle | null> {
    if (!this.sessions.has(resourceId)) return null;
    const failures = this.screencastFailures.get(resourceId) ?? 0;
    if (failures > 0) {
      this.screencastFailures.set(resourceId, failures - 1);
      throw new Error('Protocol error (Page.startScreencast): Not attached to an active page');
    }
    if (this.attachDelayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, this.attachDelayMs));
    this.captures.set(resourceId, onCapture);
    this.attached.push(resourceId);
    return {
      stop: async () => {
        this.captures.delete(resourceId);
        this.stoppedCasts.push(resourceId);
      }
    };
  }

  surfaceRevision(resourceId: string): number | null {
    return this.revisions.get(resourceId) ?? null;
  }

  setRevision(resourceId: string, revision: number): void {
    this.revisions.set(resourceId, revision);
  }

  deliver(resourceId: string, c: ScreencastCapture): void {
    this.captures.get(resourceId)?.(c);
  }
}

async function seedResource(
  store: InMemoryInteractionStore,
  ownerSubjectId = ACCOUNT
): Promise<string> {
  const resourceId = newEntityId();
  const nodeId = newEntityId();
  await store.openResource({
    resourceId,
    scope: { tenantId: 'tenant', workspaceId: 'workspace' },
    ownerSubjectId,
    nodeId,
    kind: 'browser',
    exclusivityKey: null,
    launchSpec: {
      resourceId,
      kind: 'browser',
      providerId: 'playwright',
      providerVersion: '0.1.0',
      nodeId,
      launchMode: 'isolated'
    },
    now: new Date()
  });
  return resourceId;
}

/** Poll until the condition holds (frame processing is async by design). */
async function until(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition timeout');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface Harness {
  provider: FakeScreencastProvider;
  store: InMemoryInteractionStore;
  source: BrowserFrameSource;
  ingested: Array<{ resourceId: string; frame: Omit<ScreenFrame, 'frameId'> }>;
  port: ReturnType<typeof createArtifactOwnedAttachmentPort>;
  artifacts: ArtifactService;
  dropped: string[];
}

async function harness(options?: {
  hub?: FrameHub;
  viewerDemand?: Pick<FrameHub, 'viewerCount' | 'onViewerChange'>;
  idleStopDelayMs?: number;
  minFrameIntervalMs?: number;
  identity?: InteractionIdentityDirectory;
  useGuard?: (input: {
    subjectId: string;
    resourceId: string;
  }) => Promise<{ allowed: true } | { refused: { code: string } }>;
  guardRecheckIntervalMs?: number;
  onUnauthorized?: (resourceId: string, code: string) => void;
}): Promise<Harness> {
  const provider = new FakeScreencastProvider();
  const store = new InMemoryInteractionStore();
  const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
  const identity: InteractionIdentityDirectory = options?.identity ?? directory;
  const port = createArtifactOwnedAttachmentPort({ artifacts, identity });
  const ingested: Harness['ingested'] = [];
  const dropped: string[] = [];
  const source = new BrowserFrameSource(
    {
      store,
      provider,
      attachments: port,
      ...(options?.viewerDemand ? { viewerDemand: options.viewerDemand } : {}),
      ...(options?.idleStopDelayMs === undefined
        ? {}
        : { idleStopDelayMs: options.idleStopDelayMs }),
      ...(options?.minFrameIntervalMs === undefined
        ? {}
        : { minFrameIntervalMs: options.minFrameIntervalMs }),
      ...(options?.useGuard === undefined ? {} : { useGuard: options.useGuard }),
      ...(options?.guardRecheckIntervalMs === undefined
        ? {}
        : { guardRecheckIntervalMs: options.guardRecheckIntervalMs }),
      ...(options?.onUnauthorized === undefined ? {} : { onUnauthorized: options.onUnauthorized }),
      onDropped: (reason) => dropped.push(reason)
    },
    options?.hub ??
      ((resourceId, frame) => {
        ingested.push({ resourceId, frame });
      })
  );
  source.start();
  return { provider, store, source, ingested, port, artifacts, dropped };
}

describe('WP07 slice B: BrowserFrameSource capture runner', () => {
  it('ingests a frame with owner attribution, derived transform and live revision', async () => {
    const h = await harness();
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.setRevision(resourceId, 7);

    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(400, 300, 800, 600));
    await until(() => h.ingested.length === 1);

    const { frame } = h.ingested[0]!;
    expect(frame.revision).toBe(7);
    expect(frame.frameRef).toBe(`cdp:${resourceId}:1`);
    expect(frame.mimeType).toBe('image/jpeg');
    expect(frame.transform).toMatchObject({
      transformRevision: 7,
      origin: { x: 0, y: 0 },
      scale: 0.5,
      rotation: '0',
      capturedWidthPx: 400,
      capturedHeightPx: 300,
      logicalWidth: 800,
      logicalHeight: 600
    });

    // The dataRef is a real owner-scoped attachment: bytes and digest resolve.
    const expected = jpegBytes(400, 300);
    const opened = await h.port.open({ attachmentId: frame.dataRef, asSubjectId: ACCOUNT });
    expect('refused' in opened).toBe(false);
    if (!('refused' in opened)) {
      expect(Buffer.from(opened.bytes)).toEqual(expected);
      expect(opened.digest).toBe(`sha256:${createHash('sha256').update(expected).digest('hex')}`);
    }

    await h.source.stop();
  });

  it('serves motion pixels only inside their bounded resource ring and persists the settled frame', async () => {
    const hub = new FrameHub();
    const h = await harness({ hub, minFrameIntervalMs: 0 });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    try {
      await until(() => h.provider.attached.includes(resourceId));
      let firstRef = '';
      for (let i = 1; i <= 9; i++) {
        const capture = captureOf(200 + i, 120, 200 + i, 120);
        h.provider.deliver(resourceId, { ...capture, motion: true });
        await until(() => hub.ring(resourceId)?.latest()?.frameId === i);
        const ring = hub.ring(resourceId)!;
        const ref = ring.latest()!.dataRef;
        expect(ring.livePixels(ref)?.bytes).toEqual(capture.bytes);
        expect(await h.port.open({ attachmentId: ref, asSubjectId: ACCOUNT })).toHaveProperty(
          'refused'
        );
        if (i === 1) firstRef = ref;
      }
      const ring = hub.ring(resourceId)!;
      expect(ring.livePixels(firstRef)).toBeUndefined();
      const lastMotion = ring.latest()!.dataRef;
      h.provider.deliver(resourceId, captureOf(420, 240, 210, 120));
      await until(() => ring.latest()?.frameId === 10);
      const finalRef = ring.latest()!.dataRef;
      expect(ring.livePixels(finalRef)).toBeUndefined();
      expect(await h.port.open({ attachmentId: finalRef, asSubjectId: ACCOUNT })).toHaveProperty(
        'bytes'
      );
      hub.fenceMoved(resourceId, true);
      expect(ring.livePixels(lastMotion)).toBeUndefined();
    } finally {
      await h.source.stop();
    }
  });

  it('skips repeated static paints but republishes changed geometry or control epochs', async () => {
    const h = await harness({ minFrameIntervalMs: 0 });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await until(() => h.ingested.length === 1);
    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(h.ingested).toHaveLength(1);
    h.provider.deliver(resourceId, captureOf(100, 100, 200, 100));
    await until(() => h.ingested.length === 2);
    await h.store.writeTombstone({
      tombstoneId: newEntityId(),
      resourceId,
      reason: 'transfer',
      now: new Date()
    });
    h.provider.deliver(resourceId, captureOf(100, 100, 200, 100));
    await until(() => h.ingested.length === 3);
    await h.source.stop();
  });

  it('rate-gates frames but delivers the newest trailing paint without another invalidation', async () => {
    const h = await harness({ minFrameIntervalMs: 150 });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));

    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await until(() => h.ingested.length === 1);
    // Inside the gate: keep only the newest pending paint.
    h.provider.deliver(resourceId, captureOf(110, 110, 100, 100));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.ingested).toHaveLength(1);
    h.provider.deliver(resourceId, captureOf(120, 120, 100, 100));
    await until(() => h.ingested.length === 2);
    expect(h.ingested[1]!.frame.frameRef).toBe(`cdp:${resourceId}:2`);
    expect(h.ingested[1]!.frame.transform.capturedWidthPx).toBe(120);
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(h.ingested).toHaveLength(2);

    await h.source.stop();
  });

  it('admits HiDPI live frames above the model image budget and rejects stale or oversized captures', async () => {
    const h = await harness({ minFrameIntervalMs: 0 });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.setRevision(resourceId, 5);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, { ...captureOf(2800, 1800, 1400, 900), surfaceRevision: 5 });
    await until(() => h.ingested.length === 1);
    expect(h.ingested[0]!.frame.transform.scale).toBe(2);
    expect(h.ingested[0]!.frame.transform.logicalWidth).toBe(1400);
    h.provider.setRevision(resourceId, 6);
    h.provider.deliver(resourceId, { ...captureOf(2800, 1800, 1400, 900), surfaceRevision: 5 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    h.provider.deliver(resourceId, { ...captureOf(4097, 1800, 1400, 900), surfaceRevision: 6 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(h.ingested).toHaveLength(1);
    await h.source.stop();
  });

  it('drops frames for unknown resources; the listener survives for siblings', async () => {
    const h = await harness();
    const ghost = newEntityId();
    h.provider.sessions.add(ghost);
    h.provider.emit({ resourceId: ghost, kind: 'started' });
    await until(() => h.provider.attached.includes(ghost));
    h.provider.deliver(ghost, captureOf(100, 100, 100, 100));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.ingested).toHaveLength(0);

    // A seeded sibling on the SAME live source still flows.
    const real = await seedResource(h.store);
    h.provider.sessions.add(real);
    h.provider.emit({ resourceId: real, kind: 'started' });
    await until(() => h.provider.attached.includes(real));
    h.provider.deliver(real, captureOf(100, 100, 100, 100));
    await until(() => h.ingested.length === 1);
    await h.source.stop();
  });

  it('a failed attachment write drops that frame without killing the cast', async () => {
    // The identity directory knows nobody: every write is refused.
    const h = await harness({
      identity: {
        kind: 'account',
        subjectOfAuthentication: async () => null,
        subjectOfUser: async () => null,
        ownerContextOfSubject: async () => null
      }
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(h.ingested).toHaveLength(0);
    // No throw escaped, no cast teardown: a later capture takes the same
    // honest drop path.
    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.ingested).toHaveLength(0);

    await h.source.stop();
  });

  it('session-stopped detaches; restart attaches a fresh cast from sequence 1', async () => {
    const h = await harness();
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await until(() => h.ingested.length === 1);

    h.provider.sessions.delete(resourceId);
    h.provider.emit({ resourceId, kind: 'stopped' });
    await until(() => h.provider.stoppedCasts.includes(resourceId));

    // Restart: a fresh cast attaches and frames flow again from sequence 1.
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.filter((id) => id === resourceId).length === 2);
    h.provider.deliver(resourceId, captureOf(100, 100, 100, 100));
    await until(() => h.ingested.length === 2);
    expect(h.ingested[1]!.frame.frameRef).toBe(`cdp:${resourceId}:1`);
    await h.source.stop();
  });

  it('a stop racing the attach does not leak the late cast handle', async () => {
    const h = await harness();
    const resourceId = await seedResource(h.store);
    h.provider.attachDelayMs = 60;
    h.provider.sessions.add(resourceId);

    h.provider.emit({ resourceId, kind: 'started' }); // attach begins (slot reserved)
    h.provider.sessions.delete(resourceId);
    h.provider.emit({ resourceId, kind: 'stopped' }); // detach wins the race
    // The attach resolves afterwards with a live handle: the frame source must
    // stop it exactly once — no orphaned CDP cast survives a lost race.
    await until(() => h.provider.stoppedCasts.includes(resourceId));
    expect(h.provider.stoppedCasts.filter((id) => id === resourceId)).toHaveLength(1);
    expect(h.provider.attached).toEqual([resourceId]);
    await h.source.stop();
  });

  it('a transient startScreencast failure retries and the cast still flows (run-6 crash shape)', async () => {
    const h = await harness();
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    // The attach races the tab's navigation: the first attempt refuses.
    h.provider.screencastFailures.set(resourceId, 1);
    h.provider.emit({ resourceId, kind: 'started' });
    // No unhandled rejection escaped (the old code crashed the process here);
    // the retry lands a live cast and frames flow.
    await until(() => h.provider.attached.includes(resourceId));
    expect(h.dropped.some((reason) => reason.startsWith('attach-retry:'))).toBe(true);
    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    await until(() => h.ingested.length === 1);
    await h.source.stop();
  });

  it('a permanent startScreencast failure drops the reserved slot honestly — no crash, no wedge', async () => {
    const h = await harness();
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    // Every attempt refuses (page permanently gone): after the bounded retries
    // the slot is released with an honest drop reason instead of an unhandled
    // rejection, and a later restart can attach cleanly.
    h.provider.screencastFailures.set(resourceId, 99);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.dropped.some((reason) => reason.startsWith('attach-failed:')));
    expect(h.provider.attached).toEqual([]);
    h.provider.emit({ resourceId, kind: 'stopped' });
    h.provider.screencastFailures.delete(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    await until(() => h.ingested.length === 1);
    await h.source.stop();
  });

  it('stop() stops every live cast and ignores further lifecycle events', async () => {
    const h = await harness();
    const a = await seedResource(h.store);
    const b = await seedResource(h.store);
    h.provider.sessions.add(a);
    h.provider.sessions.add(b);
    h.provider.emit({ resourceId: a, kind: 'started' });
    h.provider.emit({ resourceId: b, kind: 'started' });
    await until(() => h.provider.attached.includes(a) && h.provider.attached.includes(b));

    await h.source.stop();
    expect(h.provider.stoppedCasts).toEqual(expect.arrayContaining([a, b]));

    // Post-stop lifecycle events reach no one (unsubscribed).
    h.provider.emit({ resourceId: a, kind: 'started' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(h.provider.stoppedCasts).toHaveLength(2);
  });

  it('reaps attachments beyond the 2×ring window; the window stays owner-readable (§15)', async () => {
    const h = await harness({ minFrameIntervalMs: 0 });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));

    // 18 distinct digests → 18 distinct attachments. The reap window keeps the
    // newest 16 (2× the FrameRing capacity 8): a viewer resuming from a stale
    // cursor still finds its frame; the two oldest slide out and are removed.
    for (let i = 0; i < 18; i += 1) {
      h.provider.deliver(resourceId, captureOf(100 + i, 100 + i, 800, 600));
      await until(() => h.ingested.length === i + 1);
    }
    await until(() => h.ingested.length === 18);
    const dataRefs = h.ingested.map((row) => row.frame.dataRef);
    expect(new Set(dataRefs).size).toBe(18);

    // Reaped ids are soft-deleted and refuse like unknown ids (reaping happens
    // before the ingesting frame, so both removals are complete by now).
    for (const id of dataRefs.slice(0, 2)) {
      expect((await h.artifacts.get('tenant', id)).status).toBe('deleted');
      expect(await h.port.open({ attachmentId: id, asSubjectId: ACCOUNT })).toEqual({
        refused: 'not-found'
      });
    }
    // Every id still inside the window remains byte-readable by the owner.
    for (const id of dataRefs.slice(2)) {
      expect((await h.artifacts.get('tenant', id)).status).toBe('available');
      const opened = await h.port.open({ attachmentId: id, asSubjectId: ACCOUNT });
      expect('refused' in opened).toBe(false);
    }

    // A changed transform can reuse the same pixels: content addressing keeps
    // ONE id, consumes no extra window slot and reaps nothing else.
    h.provider.deliver(resourceId, captureOf(117, 117, 801, 600));
    await until(() => h.ingested.length === 19);
    expect(h.ingested[18]!.frame.dataRef).toBe(dataRefs[17]);
    expect((await h.artifacts.get('tenant', dataRefs[2]!)).status).toBe('available');

    await h.source.stop();
  });
});

/**
 * 2026-10-16 revocation gate: an ESTABLISHED cast must stop producing when
 * the enterprise use authority behind the resource dies. The guard re-check
 * rides the frame path (throttled); refusal stops that resource's cast and
 * hands it to the composition's invalidation callback — capture never
 * outlives its authority as "owner history".
 */
describe('BrowserFrameSource — continued-production use re-verification', () => {
  it('stops the cast and hands off on refusal: no attachment, no ingest', async () => {
    let allowed = true;
    const handedOff: Array<{ resourceId: string; code: string }> = [];
    const h = await harness({
      minFrameIntervalMs: 0,
      guardRecheckIntervalMs: 0,
      useGuard: async () =>
        allowed ? { allowed: true } : { refused: { code: 'endpoint_revoked' } },
      onUnauthorized: (resourceId, code) => handedOff.push({ resourceId, code })
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));

    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    await until(() => h.ingested.length === 1);

    // Authority dies mid-cast: the next capture must not become an owner
    // attachment or a hub frame.
    allowed = false;
    const before = await h.artifacts.list('tenant');
    h.provider.deliver(resourceId, captureOf(120, 120, 800, 600));
    await until(() => handedOff.length === 1);
    await until(() => h.provider.stoppedCasts.includes(resourceId));
    expect(h.ingested).toHaveLength(1);
    expect(h.dropped.some((reason) => reason.startsWith('use-unauthorized:'))).toBe(true);
    expect(handedOff).toEqual([{ resourceId, code: 'endpoint_revoked' }]);
    // No new owner attachment appeared for the refused frame.
    expect(await h.artifacts.list('tenant')).toHaveLength(before.length);
    // The cast is gone: further deliveries reach no callback at all.
    h.provider.deliver(resourceId, captureOf(140, 140, 800, 600));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.ingested).toHaveLength(1);

    await h.source.stop();
  });

  it('throttles re-checks: captures inside the window do not re-verify', async () => {
    let checks = 0;
    const h = await harness({
      minFrameIntervalMs: 0,
      guardRecheckIntervalMs: 80,
      useGuard: async () => {
        checks += 1;
        return { allowed: true };
      }
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    h.provider.deliver(resourceId, captureOf(110, 110, 800, 600));
    await until(() => h.ingested.length === 2);
    expect(checks).toBe(1);
    // Past the window the next capture re-verifies.
    await new Promise((resolve) => setTimeout(resolve, 100));
    h.provider.deliver(resourceId, captureOf(120, 120, 800, 600));
    await until(() => h.ingested.length === 3);
    expect(checks).toBe(2);
    await h.source.stop();
  });

  it('a guard outage drops the frame fail-closed without tearing down the cast', async () => {
    let down = false;
    const h = await harness({
      minFrameIntervalMs: 0,
      guardRecheckIntervalMs: 0,
      useGuard: async () => {
        if (down) throw new Error('registry unreachable');
        return { allowed: true };
      }
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await until(() => h.provider.attached.includes(resourceId));
    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    await until(() => h.ingested.length === 1);

    down = true;
    h.provider.deliver(resourceId, captureOf(120, 120, 800, 600));
    await until(() => h.dropped.some((reason) => reason.startsWith('use-guard-error:')));
    expect(h.ingested).toHaveLength(1);
    expect(h.provider.stoppedCasts).not.toContain(resourceId);
    // The cast survives; the next window can produce again.
    down = false;
    h.provider.deliver(resourceId, captureOf(140, 140, 800, 600));
    await until(() => h.ingested.length === 2);
    await h.source.stop();
  });
});

describe('BrowserFrameSource — viewer-demand gating', () => {
  function dummySession(hub: FrameHub): ViewLaneSession {
    const sink: LaneSink = { send: () => undefined, close: () => undefined };
    return new ViewLaneSession({
      gateway: new ViewGateway(),
      control: {} as ControlChannel,
      hub,
      fenceOf: async () => 1,
      subjectId: ACCOUNT,
      sink
    });
  }

  it('defers screencast attach until viewer registers, detaches after idle grace, and re-attaches cleanly', async () => {
    const hub = new FrameHub();
    const h = await harness({
      hub,
      viewerDemand: hub,
      idleStopDelayMs: 40,
      minFrameIntervalMs: 0
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(h.provider.attached).toEqual([]);

    const s1 = dummySession(hub);
    hub.register(s1, resourceId);
    await until(() => h.provider.attached.length === 1);
    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    await until(() => hub.ring(resourceId)?.latest()?.frameId === 1);
    expect(hub.ring(resourceId)?.latest()?.frameRef).toBe(`cdp:${resourceId}:1`);

    // Transient re-watch within grace window keeps the cast alive without detaching.
    hub.unregister(s1, resourceId);
    hub.register(s1, resourceId);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.provider.stoppedCasts).toEqual([]);
    expect(h.provider.attached).toHaveLength(1);

    // Leaving with no viewer detaches after idleStopDelayMs.
    hub.unregister(s1, resourceId);
    await until(() => h.provider.stoppedCasts.includes(resourceId));

    // Reconnecting attaches again with monotonic frameRef sequence.
    hub.register(s1, resourceId);
    await until(() => h.provider.attached.length === 2);
    h.provider.deliver(resourceId, captureOf(120, 120, 800, 600));
    await until(() => hub.ring(resourceId)?.latest()?.frameId === 2);
    expect(hub.ring(resourceId)?.latest()?.frameRef).toBe(`cdp:${resourceId}:2`);

    await h.source.stop();
  });

  it('does not re-attach a revoked or stopped session when a viewer connects', async () => {
    const hub = new FrameHub();
    let allowed = true;
    const h = await harness({
      hub,
      viewerDemand: hub,
      idleStopDelayMs: 10,
      minFrameIntervalMs: 0,
      guardRecheckIntervalMs: 0,
      useGuard: async () => (allowed ? { allowed: true } : { refused: { code: 'revoked' } })
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    const s1 = dummySession(hub);
    hub.register(s1, resourceId);
    await until(() => h.provider.attached.length === 1);

    allowed = false;
    h.provider.deliver(resourceId, captureOf(100, 100, 800, 600));
    await until(() => h.provider.stoppedCasts.includes(resourceId));
    hub.unregister(s1, resourceId);
    hub.register(s1, resourceId);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(h.provider.attached).toHaveLength(1);

    const idleStopped = await seedResource(h.store);
    h.provider.sessions.add(idleStopped);
    h.provider.emit({ resourceId: idleStopped, kind: 'started' });
    h.provider.sessions.delete(idleStopped);
    h.provider.emit({ resourceId: idleStopped, kind: 'stopped' });
    hub.register(s1, idleStopped);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(h.provider.attached).not.toContain(idleStopped);

    await h.source.stop();
  });

  it('serializes attach/detach across viewer leave-rejoin and drains pending writes before reattach', async () => {
    const hub = new FrameHub();
    const events: string[] = [];
    const listeners = new Set<(c: SessionChange) => void>();
    let releaseFirstWrite!: () => void;
    let firstWrite = true;
    const removedIds: string[] = [];
    let nextId = 0;

    const store = new InMemoryInteractionStore();
    const resourceId = await seedResource(store);

    const capturedCallbacks: Array<(c: ScreencastCapture) => void> = [];
    const source = new BrowserFrameSource(
      {
        store,
        provider: {
          onSessionChange: (l: (change: SessionChange) => void) => {
            listeners.add(l);
            return () => listeners.delete(l);
          },
          surfaceRevision: () => 1,
          startScreencast: async (_id: string, cb: (c: ScreencastCapture) => void) => {
            capturedCallbacks.push(cb);
            const idx = capturedCallbacks.length;
            events.push(`attach-${idx}`);
            await new Promise((r) => setTimeout(r, 15));
            return {
              stop: async () => {
                events.push(`stop-${idx}`);
              }
            };
          }
        } as unknown as ScreencastCapableProvider,
        attachments: {
          write: async () => {
            const id = `att-${++nextId}`;
            events.push(`write:${id}`);
            if (firstWrite) {
              firstWrite = false;
              await new Promise<void>((resolve) => {
                releaseFirstWrite = resolve;
              });
            }
            return { attachmentId: id };
          },
          remove: async ({ attachmentId }: { attachmentId: string }) => {
            removedIds.push(attachmentId);
            events.push(`remove:${attachmentId}`);
          }
        } as never,
        viewerDemand: hub,
        idleStopDelayMs: 0,
        minFrameIntervalMs: 0,
        guardRecheckIntervalMs: 0
      },
      hub
    );
    source.start();
    for (const l of listeners) l({ resourceId, kind: 'started' });

    const s1 = dummySession(hub);
    // Attach starts for viewer 1, settles, then a capture write is held in flight during leave/rejoin.
    hub.register(s1, resourceId);
    await until(() => capturedCallbacks.length === 1 && events.includes('attach-1'));
    await new Promise((r) => setTimeout(r, 20));
    capturedCallbacks[0]!(captureOf(100, 100, 800, 600));
    await until(() => events.includes('write:att-1'));
    hub.unregister(s1, resourceId);
    await new Promise((r) => setTimeout(r, 20));
    // Re-registering viewer 2 must wait for att-1 write/chain cleanup before starting attach-2.
    hub.register(s1, resourceId);
    await new Promise((r) => setTimeout(r, 20));
    expect(capturedCallbacks.length).toBe(1);
    releaseFirstWrite();
    await until(() => capturedCallbacks.length >= 2 || events.includes('attach-2'));
    expect(removedIds).toContain('att-1');
    await source.stop();
  });

  it('rechecks enterprise useGuard and revokes unwatched live sessions on schedule', async () => {
    const hub = new FrameHub();
    let allowed = true;
    const revoked: Array<{ resourceId: string; code: string }> = [];
    const h = await harness({
      hub,
      viewerDemand: hub,
      idleStopDelayMs: 10,
      minFrameIntervalMs: 0,
      guardRecheckIntervalMs: 20,
      useGuard: async () => (allowed ? { allowed: true } : { refused: { code: 'member_removed' } }),
      onUnauthorized: (resourceId, code) => revoked.push({ resourceId, code })
    });
    const resourceId = await seedResource(h.store);
    h.provider.sessions.add(resourceId);
    h.provider.emit({ resourceId, kind: 'started' });
    expect(h.provider.attached).toEqual([]);

    allowed = false;
    await until(() => revoked.length === 1);
    expect(revoked).toEqual([{ resourceId, code: 'member_removed' }]);

    await h.source.stop();
  });

  it('keeps cast alive when a viewer rejoins during an in-flight attach while idle detach was queued', async () => {
    const hub = new FrameHub();
    const listeners = new Set<(c: SessionChange) => void>();
    const stops: string[] = [];
    let releaseAttach!: (h: { stop: () => Promise<void> }) => void;
    let capturedCb!: (c: ScreencastCapture) => void;
    let attachCalls = 0;

    const store = new InMemoryInteractionStore();
    const resourceId = await seedResource(store);

    const source = new BrowserFrameSource(
      {
        store,
        provider: {
          onSessionChange: (l: (change: SessionChange) => void) => {
            listeners.add(l);
            return () => listeners.delete(l);
          },
          surfaceRevision: () => 1,
          startScreencast: async (_id: string, cb: (c: ScreencastCapture) => void) => {
            attachCalls += 1;
            capturedCb = cb;
            return new Promise((resolve) => {
              releaseAttach = resolve;
            });
          }
        } as unknown as ScreencastCapableProvider,
        attachments: {
          write: async () => ({ attachmentId: newEntityId() })
        } as never,
        viewerDemand: hub,
        idleStopDelayMs: 0,
        minFrameIntervalMs: 0
      },
      hub
    );
    source.start();
    for (const l of listeners) l({ resourceId, kind: 'started' });

    const v1 = dummySession(hub);
    const v2 = dummySession(hub);
    hub.register(v1, resourceId);
    await until(() => attachCalls === 1);
    // Viewer leaves while attach is still in flight (queues detachIfIdle), then viewer 2 joins before attach settles.
    hub.unregister(v1, resourceId);
    hub.register(v2, resourceId);

    releaseAttach({
      stop: async () => {
        stops.push('stopped');
      }
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(stops).toEqual([]);
    capturedCb(captureOf(100, 100, 800, 600));
    await until(() => Boolean(hub.ring(resourceId)?.latest()));
    await source.stop();
  });

  it('isolates slow guard checks per resource across ticks and retries failed revocation sweeps', async () => {
    const hub = new FrameHub();
    const revoked: string[] = [];
    let fastAllowed = true;
    let fastChecks = 0;
    let rejectFirstSweep = true;
    let sweepCalls = 0;
    const h = await harness({
      hub,
      viewerDemand: hub,
      idleStopDelayMs: 10,
      minFrameIntervalMs: 0,
      guardRecheckIntervalMs: 20,
      useGuard: async ({ resourceId }) => {
        if (resourceId === slowRes) {
          return new Promise(() => undefined);
        }
        fastChecks += 1;
        if (fastAllowed) {
          if (fastChecks >= 2) fastAllowed = false;
          return { allowed: true };
        }
        return { refused: { code: 'member_removed' } };
      },
      onUnauthorized: async (resourceId) => {
        sweepCalls += 1;
        if (rejectFirstSweep) {
          rejectFirstSweep = false;
          throw new Error('transient sweep error');
        }
        revoked.push(resourceId);
      }
    });
    const slowRes = await seedResource(h.store);
    const fastRes = await seedResource(h.store);
    h.provider.sessions.add(slowRes);
    h.provider.sessions.add(fastRes);
    h.provider.emit({ resourceId: slowRes, kind: 'started' });
    h.provider.emit({ resourceId: fastRes, kind: 'started' });

    await until(() => revoked.includes(fastRes));
    expect(fastChecks).toBeGreaterThanOrEqual(3);
    expect(sweepCalls).toBeGreaterThanOrEqual(2);
    expect(revoked).toEqual([fastRes]);
    await h.source.stop();
  });

  it('drains abandoned attach write before replacement attach runs when zero-grace disconnect races startScreencast', async () => {
    const hub = new FrameHub();
    const listeners = new Set<(c: SessionChange) => void>();
    const events: string[] = [];
    let releaseFirstAttach!: (h: { stop: () => Promise<void> }) => void;
    let releaseWrite!: () => void;
    let attachCount = 0;

    const store = new InMemoryInteractionStore();
    const resourceId = await seedResource(store);

    const source = new BrowserFrameSource(
      {
        store,
        provider: {
          onSessionChange: (l: (change: SessionChange) => void) => {
            listeners.add(l);
            return () => listeners.delete(l);
          },
          surfaceRevision: () => 1,
          startScreencast: async (_id: string, cb: (c: ScreencastCapture) => void) => {
            attachCount += 1;
            const n = attachCount;
            events.push(`start-${n}`);
            if (n === 1) {
              // Trigger a capture BEFORE startScreencast resolves so entry.chain has a pending write on late abort.
              cb(captureOf(100, 100, 800, 600));
              return new Promise((resolve) => {
                releaseFirstAttach = resolve;
              });
            }
            return { stop: async () => undefined };
          }
        } as unknown as ScreencastCapableProvider,
        attachments: {
          write: async () => {
            events.push('write-start');
            await new Promise<void>((resolve) => {
              releaseWrite = resolve;
            });
            events.push('write-end');
            return { attachmentId: 'reused-att' };
          },
          remove: async () => {
            events.push('remove-att');
          }
        } as never,
        viewerDemand: hub,
        idleStopDelayMs: 0,
        minFrameIntervalMs: 0
      },
      hub
    );
    source.start();
    for (const l of listeners) l({ resourceId, kind: 'started' });

    const s1 = dummySession(hub);
    hub.register(s1, resourceId);
    await until(() => events.includes('write-start'));
    // Disconnect while startScreencast is still pending; then let first attach resolve with late handle.
    hub.unregister(s1, resourceId);
    releaseFirstAttach({
      stop: async () => {
        events.push('stop-1');
      }
    });
    await until(() => events.includes('stop-1'));
    // Now rejoin with another viewer — second attach must wait until abandoned write/remove finishes.
    hub.register(s1, resourceId);
    await new Promise((r) => setTimeout(r, 20));
    expect(attachCount).toBe(1);
    releaseWrite();
    await until(() => attachCount === 2 && events.includes('remove-att'));
    expect(events.indexOf('remove-att')).toBeLessThan(events.indexOf('start-2'));
    await source.stop();
  });

  it('evicts an attaching cast on unwatched revocation and does not block stop() on unresolved attach', async () => {
    const hub = new FrameHub();
    const listeners = new Set<(c: SessionChange) => void>();
    const dropped: string[] = [];
    let captureCb: ((c: ScreencastCapture) => void) | undefined;
    let releaseAttach!: (h: { stop: () => Promise<void> }) => void;
    let releaseGuard!: (verdict: { allowed: true } | { refused: { code: string } }) => void;
    let stopCalled = 0;
    let blockGuard = true;

    const store = new InMemoryInteractionStore();
    const resourceId = await seedResource(store);
    const resourceId2 = await seedResource(store);

    const source = new BrowserFrameSource(
      {
        store,
        provider: {
          onSessionChange: (l: (change: SessionChange) => void) => {
            listeners.add(l);
            return () => listeners.delete(l);
          },
          surfaceRevision: () => 1,
          startScreencast: async (_id: string, cb: (c: ScreencastCapture) => void) => {
            captureCb = cb;
            return new Promise((resolve) => {
              releaseAttach = resolve;
            });
          }
        } as unknown as ScreencastCapableProvider,
        attachments: {
          write: async () => ({ attachmentId: 'att-revoked' })
        } as never,
        useGuard: async () => {
          if (blockGuard) {
            return new Promise((resolve) => {
              releaseGuard = resolve;
            });
          }
          return { allowed: true };
        },
        guardRecheckIntervalMs: 15,
        viewerDemand: hub,
        onDropped: (reason) => dropped.push(reason),
        idleStopDelayMs: 0,
        minFrameIntervalMs: 0
      },
      hub
    );
    source.start();
    for (const l of listeners) l({ resourceId, kind: 'started' });

    // Wait for unwatched guard check to enter flight, then start viewer attach before it refuses.
    await until(() => releaseGuard !== undefined);
    const s1 = dummySession(hub);
    hub.register(s1, resourceId);
    await until(() => captureCb !== undefined);

    releaseGuard({ refused: { code: 'revoked' } });
    await until(() => dropped.some((r) => r.startsWith('use-unauthorized:')));
    captureCb!(captureOf(100, 100, 800, 600));
    await new Promise((r) => setTimeout(r, 25));
    expect(hub.ring(resourceId)?.latest()).toBeUndefined();
    releaseAttach({ stop: async () => undefined });

    // A session can end while its initial provider attach is still unresolved.
    blockGuard = false;
    captureCb = undefined;
    for (const l of listeners) l({ resourceId: resourceId2, kind: 'started' });
    hub.register(s1, resourceId2);
    await until(() => captureCb !== undefined);
    for (const listener of listeners) listener({ resourceId: resourceId2, kind: 'stopped' });
    await Promise.race([
      source.stop(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('stop timed out')), 500))
    ]);
    releaseAttach({
      stop: async () => {
        stopCalled += 1;
      }
    });
    await until(() => stopCalled === 1);
  });
});
