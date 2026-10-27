import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  createBrowserUseToolAccess,
  type BrowserToolContext
} from '@keeco/plugins/builtin/browser';
import type { BrowserUseService } from '@keeco/browser-use';
import type { Observation } from '@keeco/interaction-contracts';

/**
 * WP13 step 4 — observation dedupe on the MODEL tool path. A consecutive
 * observation whose model-visible projection (request + revision + part
 * content, refs excluded) is identical collapses into a compact `unchanged`
 * receipt pointing at the last FULL observation. Everything else — content
 * change, revision bump, different budget, screenshots, errors, other runs
 * and resources — still returns the full parts. The service is a stub: these
 * cases assert the tool layer's receipt contract, not provider behavior.
 */

const RUN = { runId: newEntityId(), accountId: newEntityId(), policyRevision: 'p', grantRef: 'g' };

const contextOf = (resourceId: string, run = RUN): BrowserToolContext => ({
  scope: { tenantId: 'tenant-dedupe', workspaceId: 'workspace-dedupe' },
  run,
  resourceId
});

type ObserveResult =
  { observation: Observation } | { error: { code: string; message: string; recovery: string } };

const serviceOf = (results: ObserveResult[]): { service: BrowserUseService } => {
  let calls = 0;
  const service = {
    async observe() {
      const result = results[Math.min(calls, results.length - 1)];
      calls += 1;
      return result;
    }
  } as unknown as BrowserUseService;
  return { service };
};

/** A minimal valid dom-only observation; overrides adjust content per case. */
const observation = (overrides: {
  observationId?: string;
  capturedAt?: string;
  revision?: number;
  parts?: Observation['parts'];
}): Observation =>
  ({
    observationId: overrides.observationId ?? newEntityId(),
    resourceId: newEntityId(),
    activationId: newEntityId(),
    generation: 1,
    capturedAt: overrides.capturedAt ?? new Date().toISOString(),
    revision: overrides.revision ?? 4,
    targetRef: 'frame:abc',
    parts: overrides.parts ?? [
      {
        mode: 'dom',
        frameRef: 'frame:abc',
        url: 'https://site.test/',
        nodes: [
          { ref: 'ta1', role: 'textbox', name: '姓名', actionable: true },
          { ref: 'tb2', role: 'button', name: '提交', actionable: true }
        ],
        truncated: false
      }
    ],
    truncated: false
  }) as Observation;

const ids = (result: unknown) =>
  result as { observationId: string; unchanged?: boolean; unchangedSince?: string };

describe('browser.observe dedupe (WP13 step 4, model path only)', () => {
  it('provides full fresh observations for deterministic contract execution', async () => {
    const data = observation({});
    const { service } = serviceOf([{ observation: data }]);
    const invoke = createBrowserUseToolAccess(service);
    const context = contextOf(newEntityId());
    await invoke('browser.observe', { modes: ['dom'] }, context);
    const fresh = await invoke('browser.observe', { modes: ['dom'], fresh: true }, context);
    expect(fresh.unchanged).toBeUndefined();
    expect(fresh.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ origin: 'https://site.test', nodes: expect.any(Array) })
      ])
    );
  });
  it('collapses a consecutive identical observation into an unchanged receipt', async () => {
    const first = observation({});
    const second = observation({ observationId: newEntityId() }); // fresh id, same content
    const { service } = serviceOf([
      { observation: first },
      { observation: second },
      { observation: second }
    ]);
    const invoke = createBrowserUseToolAccess(service);

    const a = ids(await invoke('browser.observe', {}, contextOf(first.resourceId)));
    expect(a.unchanged).toBeUndefined();
    expect(a.observationId).toBe(first.observationId);

    const b = ids(await invoke('browser.observe', {}, contextOf(first.resourceId)));
    expect(b.unchanged).toBe(true);
    expect(b.observationId).toBe(second.observationId);
    expect(b.unchangedSince).toBe(first.observationId);
    expect((b as unknown as { parts: unknown[] }).parts).toEqual([]);

    // A third identical poll still points at the LAST FULL observation.
    const c = ids(await invoke('browser.observe', {}, contextOf(first.resourceId)));
    expect(c.unchangedSince).toBe(first.observationId);
  });

  it('is ref-independent: fresh refs with identical content and revision still dedupe', async () => {
    // The registry reuses refs on unchanged pages; should a provider mint
    // fresh ones anyway, the stored observation's refs remain quotable (same
    // revision), so the compact receipt stays honest.
    const first = observation({});
    const second = observation({
      parts: [
        {
          mode: 'dom',
          frameRef: 'frame:abc',
          url: 'https://site.test/',
          nodes: [
            { ref: 'tz9', role: 'textbox', name: '姓名', actionable: true },
            { ref: 'tz8', role: 'button', name: '提交', actionable: true }
          ],
          truncated: false
        }
      ]
    });
    const { service } = serviceOf([{ observation: first }, { observation: second }]);
    const invoke = createBrowserUseToolAccess(service);
    await invoke('browser.observe', {}, contextOf(first.resourceId));
    const b = ids(await invoke('browser.observe', {}, contextOf(first.resourceId)));
    expect(b.unchanged).toBe(true);
  });

  it('returns full parts once content, revision, or budget changes', async () => {
    const base = observation({});
    const changedContent = observation({
      parts: [
        {
          mode: 'dom',
          frameRef: 'frame:abc',
          url: 'https://site.test/',
          nodes: [{ ref: 'ta1', role: 'textbox', name: '邮箱', actionable: true }],
          truncated: false
        }
      ]
    });
    const bumpedRevision = observation({ revision: 5 });
    const { service } = serviceOf([
      { observation: base },
      { observation: base },
      { observation: changedContent },
      { observation: changedContent },
      { observation: bumpedRevision }
    ]);
    const invoke = createBrowserUseToolAccess(service);
    const ctx = contextOf(base.resourceId);

    await invoke('browser.observe', {}, ctx); // seed the stored observation
    const deduped = ids(await invoke('browser.observe', {}, ctx));
    expect(deduped.unchanged).toBe(true);

    const contentChanged = ids(await invoke('browser.observe', {}, ctx));
    expect(contentChanged.unchanged).toBeUndefined();
    expect(contentChanged.observationId).toBe(changedContent.observationId);

    // Identical to the NEW content → dedupes against the new full observation.
    const reDeduped = ids(await invoke('browser.observe', {}, ctx));
    expect(reDeduped.unchanged).toBe(true);
    expect(reDeduped.unchangedSince).toBe(changedContent.observationId);

    // A revision bump is a different observation even with identical content.
    const revisionBumped = ids(await invoke('browser.observe', {}, ctx));
    expect(revisionBumped.unchanged).toBeUndefined();

    // A different text budget is a different request → full result.
    const budgeted = ids(
      await invoke('browser.observe', { modes: ['dom'], textBudgetBytes: 512 }, ctx)
    );
    expect(budgeted.unchanged).toBeUndefined();
  });

  it('never dedupes screenshots, and clears the stored entry after one', async () => {
    const text = observation({});
    const shot: Observation = observation({
      parts: [
        {
          mode: 'image',
          attachmentRef: newEntityId(),
          frameRef: 'shot:1',
          mimeType: 'image/png',
          byteSize: 2048,
          widthPx: 640,
          heightPx: 480,
          transform: {
            transformRevision: 4,
            origin: { x: 0, y: 0 },
            scale: 1,
            rotation: '0',
            capturedWidthPx: 640,
            capturedHeightPx: 480,
            logicalWidth: 640,
            logicalHeight: 480
          }
        }
      ]
    });
    const { service } = serviceOf([
      { observation: text },
      { observation: shot },
      { observation: text }
    ]);
    const invoke = createBrowserUseToolAccess(service);
    const ctx = contextOf(text.resourceId);

    await invoke('browser.observe', {}, ctx);
    const withImage = ids(await invoke('browser.observe', { modes: ['dom', 'image'] }, ctx));
    expect(withImage.unchanged).toBeUndefined();

    // After a screenshot the stored text digest is gone: the next identical
    // TEXT observation is served in full rather than compared across a frame
    // the model has not seen in text form.
    const textAgain = ids(await invoke('browser.observe', {}, ctx));
    expect(textAgain.unchanged).toBeUndefined();
  });

  it('keys state per run and per resource, and stays bounded', async () => {
    const first = observation({});
    const { service } = serviceOf([{ observation: first }, { observation: first }]);
    const invoke = createBrowserUseToolAccess(service);
    const otherRun = { ...RUN, runId: newEntityId() };
    const otherResource = newEntityId();

    // Different run, same resource → independent store.
    await invoke('browser.observe', {}, contextOf(first.resourceId));
    const otherRunResult = ids(
      await invoke('browser.observe', {}, contextOf(first.resourceId, otherRun))
    );
    expect(otherRunResult.unchanged).toBeUndefined();

    // Different resource, same run → independent store.
    const otherResourceResult = ids(await invoke('browser.observe', {}, contextOf(otherResource)));
    expect(otherResourceResult.unchanged).toBeUndefined();

    // Bounded: filling beyond the cap evicts the oldest entry, so a repeat
    // observation of the very first resource is served in full again.
    for (let index = 0; index < 300; index += 1) {
      await invoke(
        'browser.observe',
        {},
        contextOf(newEntityId(), { ...RUN, runId: newEntityId() })
      );
    }
    const evicted = ids(await invoke('browser.observe', {}, contextOf(first.resourceId, otherRun)));
    expect(evicted.unchanged).toBeUndefined();
  });

  it('passes errors through untouched and stores nothing', async () => {
    const first = observation({});
    const error = { error: { code: 'resource_busy', message: 'lease', recovery: 'retry' } };
    const { service } = serviceOf([{ observation: first }, error, { observation: first }]);
    const invoke = createBrowserUseToolAccess(service);
    const ctx = contextOf(first.resourceId);
    await invoke('browser.observe', {}, ctx);
    const failed = (await invoke('browser.observe', {}, ctx)) as { error: { code: string } };
    expect(failed.error.code).toBe('resource_busy');
    // The stored entry survived the failure: the next identical observation
    // still dedupes against the last FULL one.
    const recovered = ids(await invoke('browser.observe', {}, ctx));
    expect(recovered.unchanged).toBe(true);
    expect(recovered.unchangedSince).toBe(first.observationId);
  });
});
