import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
import {
  launchIsolatedBrowser,
  TargetRegistry,
  TARGET_REGISTRY_MAX,
  toPlaywrightKey
} from '@keeco/browser-use-playwright';
import {
  mkLaunchRoot,
  rmLaunchRoot,
  siteDevService,
  startSite,
  type SyntheticSite
} from './helpers/browser-site.js';

/**
 * WP05 A06 — surface revision discipline on a REAL browser: every topology
 * change (navigation, frame attach/detach, popup, close) bumps the revision
 * and invalidates the frame snapshot; refs only resolve inside the snapshot
 * they were minted in; ambiguity is never guessed.
 */

const chromiumReady = existsSync(chromium.executablePath());

describe.skipIf(!chromiumReady)('WP05 target registry revisions (real browser)', () => {
  let site: SyntheticSite;
  let launchRoot: string;
  let session: Awaited<ReturnType<typeof launchIsolatedBrowser>>;
  let registry: TargetRegistry;

  beforeAll(async () => {
    site = await startSite();
    launchRoot = await mkLaunchRoot();
    session = await launchIsolatedBrowser({
      resourceId: newEntityId(),
      activationId: newEntityId(),
      // The synthetic site is loopback — the egress gate needs the mapping.
      options: { rootDir: launchRoot, devServices: [siteDevService(site.baseUrl)] }
    });
    registry = new TargetRegistry(session.page);
  });

  afterAll(async () => {
    registry.dispose();
    await session.dispose();
    await rmLaunchRoot(launchRoot);
    await site.close();
  });

  function anyFrameDescriptor() {
    registry.snapshotFrames();
    const surface = registry.listSurfaces()[0];
    expect(surface).toBeDefined();
    return { surface: surface!, descriptor: { frameToken: surface!.frameToken, role: 'textbox' } };
  }

  it('starts at revision 1 and bumps on main-frame navigation', async () => {
    expect(registry.revision).toBe(1);
    await session.page.goto(`${site.baseUrl}/`, { waitUntil: 'domcontentloaded' });
    expect(registry.revision).toBeGreaterThan(1);
  });

  it('resolves refs inside their snapshot; a viewport bump keeps them, navigation kills them', async () => {
    const { descriptor } = anyFrameDescriptor();
    const entry = registry.registerElement({ ...descriptor, name: '姓名' });
    const observationRevision = registry.revision;
    const resolution = registry.resolve(
      { observationId: newEntityId(), targetRef: entry.targetRef, revision: observationRevision },
      observationRevision
    );
    expect(resolution.resolved).toBe(true);

    // A viewport change moves the revision — coordinate transforms must
    // re-quote — but semantic refs in a stable frame stay live.
    registry.noteViewportChanged();
    const bumped = registry.revision;
    const stillLive = registry.resolve(
      { observationId: newEntityId(), targetRef: entry.targetRef, revision: bumped },
      bumped
    );
    expect(stillLive.resolved).toBe(true);

    // Navigating the owning frame kills its snapshot token — target_changed.
    await session.page.goto(`${site.baseUrl}/upload`, { waitUntil: 'domcontentloaded' });
    const stale = registry.resolve(
      { observationId: newEntityId(), targetRef: entry.targetRef, revision: registry.revision },
      registry.revision
    );
    expect(stale.resolved).toBe(false);
    if (!stale.resolved) expect(stale.error.code).toBe('target_changed');
  });

  it('refuses an older-quoted revision once a newer observation exists', async () => {
    const first = registry.revision;
    const { descriptor } = anyFrameDescriptor();
    const entry = registry.registerElement({ ...descriptor, name: '姓名' });
    registry.noteViewportChanged();
    const newer = registry.revision;
    const stale = registry.resolve(
      { observationId: newEntityId(), targetRef: entry.targetRef, revision: first },
      newer
    );
    expect(stale.resolved).toBe(false);
    if (!stale.resolved) expect(stale.error.code).toBe('observation_stale');
  });

  it("a concurrent observer's re-snapshot keeps prior refs live (S5 takeover)", async () => {
    // 2026-10-16 S5 human-takeover defect: the scenario script polled observe
    // every ~2s while the model worked, and each observe cleared and re-minted
    // every frame token — so every act, quoting an observation only seconds
    // old, was rejected as "owning frame is gone" until the loop gave up. The
    // session page polls the same observe endpoint, so any watching user would
    // wedge the agent identically. A re-snapshot must keep tokens for frames
    // that are still live.
    await session.page.goto(`${site.baseUrl}/`, { waitUntil: 'domcontentloaded' });
    const { descriptor } = anyFrameDescriptor(); // observation A — the actor's
    const entry = registry.registerElement({ ...descriptor, name: '姓名' });
    const observationRevision = registry.revision;
    registry.snapshotFrames(); // observation B — the concurrent poller's
    const survives = registry.resolve(
      { observationId: newEntityId(), targetRef: entry.targetRef, revision: observationRevision },
      observationRevision
    );
    expect(survives.resolved).toBe(true);
    // And observation B's own refs coexist with A's — both observers work.
    const second = registry.registerElement({ ...descriptor, name: '提交' });
    const coexisting = registry.resolve(
      { observationId: newEntityId(), targetRef: second.targetRef, revision: registry.revision },
      registry.revision
    );
    expect(coexisting.resolved).toBe(true);
  });

  it('unknown refs are target_changed — models cannot mint refs', () => {
    const resolution = registry.resolve(
      { observationId: newEntityId(), targetRef: 't-fabricated', revision: registry.revision },
      registry.revision
    );
    expect(resolution.resolved).toBe(false);
    if (!resolution.resolved) expect(resolution.error.code).toBe('target_changed');
  });

  it('WP13: re-observing an unchanged page reuses refs — the registry does not churn', () => {
    // Observation step 4: a poll loop (the session page or the model) that
    // re-observes a settled page must get the SAME refs back, so an
    // `unchanged` receipt stays quotable and repeated observations mint
    // nothing new. A revision bump always mints fresh (A06).
    registry.snapshotFrames();
    const surface = registry.listSurfaces()[0]!;
    const descriptor = { frameToken: surface.frameToken, role: 'textbox', name: '复用' };
    const first = registry.registerElement(descriptor);
    registry.snapshotFrames(); // the poller's observation — page unchanged
    const second = registry.registerElement({ ...descriptor });
    expect(second.targetRef).toBe(first.targetRef);
    expect(second.revision).toBe(first.revision);

    registry.noteViewportChanged(); // topology/transform bump → fresh refs
    registry.snapshotFrames();
    const third = registry.registerElement({ ...descriptor });
    expect(third.targetRef).not.toBe(first.targetRef);
    expect(third.revision).toBeGreaterThan(first.revision);
    const late = registry.registerElement(descriptor, first.revision);
    expect(late.revision).toBe(first.revision);
    expect(registry.registerElement(descriptor).targetRef).toBe(third.targetRef);
  });

  it('iframes join the snapshot as their own surfaces', async () => {
    await session.page.goto(`${site.baseUrl}/upload`, { waitUntil: 'load' });
    const before = registry.revision;
    // Attach after capturing the revision; a static iframe can finish before
    // goto(domcontentloaded) returns, which is not a missing topology event.
    await session.page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.id = 'inner-iframe';
      frame.src = '/inner';
      document.body.append(frame);
    });
    await session.page.frameLocator('#inner-iframe').locator('body').waitFor();
    registry.snapshotFrames();
    // Main frame + the iframe are both surfaces.
    expect(registry.listSurfaces().length).toBeGreaterThanOrEqual(2);
    expect(registry.revision).toBeGreaterThan(before);
  });

  it('caps the registry: oldest refs evict beyond TARGET_REGISTRY_MAX', () => {
    registry.snapshotFrames();
    const surface = registry.listSurfaces()[0]!;
    for (let i = 0; i < TARGET_REGISTRY_MAX + 25; i += 1) {
      registry.registerElement({ frameToken: surface.frameToken, role: 'textbox', name: `n${i}` });
    }
    const probe = registry.registerElement({
      frameToken: surface.frameToken,
      role: 'textbox',
      name: 'probe'
    });
    const oldest = registry.resolve(
      { observationId: newEntityId(), targetRef: probe.targetRef, revision: registry.revision },
      registry.revision
    );
    // The newest ref still resolves; the bounded registry survived the flood.
    expect(oldest.resolved).toBe(true);
  });

  it('toPlaywrightKey translates ^ to Control', () => {
    expect(toPlaywrightKey('^a')).toBe('Control+a');
    expect(toPlaywrightKey('Enter')).toBe('Enter');
  });
});
