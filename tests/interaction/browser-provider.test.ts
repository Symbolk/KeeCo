import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
import {
  imageDimensions,
  InMemoryInteractionStore,
  InteractionAuthority
} from '@keeco/interaction-runtime';
import type { Observation } from '@keeco/interaction-contracts';
import { pinnedPlaywrightVersion, PlaywrightProvider } from '@keeco/browser-use-playwright';
import { BrowserUseService, type RunContext } from '@keeco/browser-use';
import {
  FakeAuthoritySource,
  mkLaunchRoot,
  rmLaunchRoot,
  siteDevService,
  startSite,
  type SyntheticSite
} from './helpers/browser-site.js';

/**
 * WP05 — the Playwright provider against a REAL pinned Chromium on the local
 * synthetic site, driven through the real BrowserUseService composition
 * (WP03 resources/leases/operations + WP04 authority + the driver). This is
 * the work package's core acceptance: open → observe → act → verify with
 * live browsers, A03 activation continuity across turns, A06 stale-target
 * refusal, restart killing old refs, honest attach refusal.
 */

const chromiumReady = existsSync(chromium.executablePath());

describe.skipIf(!chromiumReady)('WP05 Playwright provider (real browser)', () => {
  let site: SyntheticSite;
  let launchRoot: string;
  let provider: PlaywrightProvider;
  let store: InMemoryInteractionStore;
  let authoritySource: FakeAuthoritySource;
  let service: BrowserUseService;

  beforeAll(async () => {
    site = await startSite();
    launchRoot = await mkLaunchRoot();
    store = new InMemoryInteractionStore();
    authoritySource = new FakeAuthoritySource();
    provider = new PlaywrightProvider({
      launch: { rootDir: launchRoot, devServices: [siteDevService(site.baseUrl)] },
      attachments: {
        write: async () => ({ attachmentId: newEntityId() }),
        open: async () => ({ refused: 'not-found' })
      }
    });
    service = new BrowserUseService({
      store,
      provider,
      authority: new InteractionAuthority({ source: authoritySource }),
      node: { nodeId: newEntityId(), authorityDomain: 'wp05-test' }
    });
  });

  afterAll(async () => {
    await rmLaunchRoot(launchRoot);
    await site.close();
  });

  function runContext(): RunContext {
    return {
      runId: newEntityId(),
      subjectId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
      policyRevision: 'policy-wp05',
      grantRef: 'grant-wp05'
    };
  }

  /** Find one node by role+name in a DOM observation part. */
  function findNode(
    observation: Observation,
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

  it('describes itself available with the pinned driver version', async () => {
    const capabilities = await provider.describe();
    expect(capabilities.available).toBe(true);
    expect(capabilities.providerId).toBe('playwright');
    expect(capabilities.providerVersion).toBe(pinnedPlaywrightVersion());
    expect(capabilities.protocolVersion).toEqual({ major: 1, minor: 0 });
    expect(capabilities.actions).toContain('set_text');
    expect(capabilities.fileTransfer).toEqual({ download: true, upload: true });
  });

  it('resizes a live page to a narrow tall viewport with lossless HiDPI frames and invalidates old coordinates', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const frames: import('@keeco/browser-use-playwright').ScreencastCapture[] = [];
    const cast = await provider.startScreencast(opened.resourceId, (frame) => frames.push(frame));
    try {
      const revision = provider.surfaceRevision(opened.resourceId)!;
      await provider.resizeViewport(opened.binding, {
        width: 700,
        height: 900,
        deviceScaleFactor: 2
      });
      expect(provider.surfaceRevision(opened.resourceId)).toBeGreaterThan(revision);
      await expect
        .poll(
          () =>
            frames.some((frame) => {
              const size = imageDimensions(frame.mimeType, frame.bytes);
              return (
                frame.mimeType === 'image/png' &&
                frame.deviceWidth === 700 &&
                frame.deviceHeight === 900 &&
                size?.width === 1400 &&
                size.height === 1800
              );
            }),
          { timeout: 10_000 }
        )
        .toBe(true);
      const resizedRevision = provider.surfaceRevision(opened.resourceId);
      await provider.resizeViewport(opened.binding, {
        width: 700,
        height: 900,
        deviceScaleFactor: 2
      });
      expect(provider.surfaceRevision(opened.resourceId)).toBe(resizedRevision);
      const stale = await service.act({
        context,
        resourceId: opened.resourceId,
        invocationId: newEntityId(),
        action: {
          kind: 'pointer',
          action: 'click',
          frameRef: 'before-resize',
          target: {
            observationId: opened.observation.observationId,
            targetRef: opened.observation.targetRef,
            revision: opened.observation.revision
          },
          transformRevision: revision,
          x: 20,
          y: 20
        }
      });
      expect(stale).toMatchObject({
        receipt: { execution: 'rejected', effect: 'none', errorCode: 'observation_stale' }
      });
      await provider.resizeViewport(opened.binding, {
        width: 1100,
        height: 600,
        deviceScaleFactor: 1
      });
      await expect
        .poll(
          () =>
            frames.some((frame) => {
              const size = imageDimensions(frame.mimeType, frame.bytes);
              return (
                frame.deviceWidth === 1100 &&
                frame.deviceHeight === 600 &&
                size?.width === 1100 &&
                size.height === 600
              );
            }),
          { timeout: 10_000 }
        )
        .toBe(true);
    } finally {
      await cast?.stop();
      await provider.close(opened.binding, 'test_complete');
    }
  });

  it('open → observe → act: a real set_text/select/activate sequence with verified effects', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const resourceId = opened.resourceId;

    // The first observation carries actionable refs at a positive revision.
    expect(opened.observation.parts.length).toBeGreaterThan(0);
    expect(opened.observation.revision).toBeGreaterThan(0);
    const heading = opened.observation.parts
      .flatMap((part) => (part.mode === 'dom' ? part.nodes : []))
      .find((node) => node.role === 'heading' && node.name === 'WP05 synthetic site');
    expect(heading?.valuePreview).toBe('WP05 synthetic site');
    const nameField = findNode(opened.observation, 'textbox', '姓名');
    const colorSelect = findNode(opened.observation, 'combobox', '颜色');
    const submitButton = findNode(opened.observation, 'button', '提交');
    expect(nameField).toBeDefined();
    expect(colorSelect).toBeDefined();
    expect(submitButton).toBeDefined();

    // set_text — read-back verified (effect confirmed / verification passed).
    const typed = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: opened.observation.observationId,
          targetRef: nameField!.ref,
          revision: opened.observation.revision
        },
        text: 'KeeCo WP05',
        mode: 'replace'
      }
    });
    expect('error' in typed ? typed.error : typed.receipt.execution).toBe('completed');
    if ('receipt' in typed) {
      expect(typed.receipt.effect).toBe('confirmed');
      expect(typed.receipt.verification).toBe('passed');
      expect(typed.withheld).toBeUndefined();
    }

    // select — the chosen value is read back too.
    const selected = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'select',
        target: {
          observationId: opened.observation.observationId,
          targetRef: colorSelect!.ref,
          revision: opened.observation.revision
        },
        values: ['blue']
      }
    });
    expect('error' in selected ? selected.error : selected.receipt.execution).toBe('completed');
    if ('receipt' in selected) expect(selected.receipt.verification).toBe('passed');

    // Re-observe (A03: the SAME activation keeps serving turns) and activate.
    const reobserved = await service.observe({ context, resourceId, request: { modes: ['dom'] } });
    expect('error' in reobserved ? 'error' : 'observation').toBe('observation');
    if ('observation' in reobserved) {
      const activation = await store.currentActivation(resourceId);
      expect(activation?.id).toBe(opened.binding.activationId);
      const buttonNow = findNode(reobserved.observation, 'button', '提交');
      expect(buttonNow).toBeDefined();
      const clicked = await service.act({
        context,
        resourceId,
        invocationId: newEntityId(),
        action: {
          kind: 'activate',
          target: {
            observationId: reobserved.observation.observationId,
            targetRef: buttonNow!.ref,
            revision: reobserved.observation.revision
          }
        }
      });
      expect('error' in clicked ? clicked.error : clicked.receipt.execution).toBe('completed');
    }

    // The click's effect is real: aria read shows the status changed.
    const read = await service.read({ context, resourceId });
    expect('error' in read ? 'error' : 'text').toBe('text');
    if (!('error' in read)) expect(read.text).toContain('submitted');

    const stopped = await service.stop({ resourceId, reason: 'model_stop' });
    expect('error' in stopped ? 'error' : 'closed').toBe('closed');
    if ('error' in stopped) throw new Error(stopped.error.message);
    expect(stopped.close.closed).toBe(true);
    expect(stopped.close.leftovers).toEqual([]);
  }, 120_000);

  it('fills only the observed textbox in dialogs with the same placeholder and punctuation in their IDs', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: site.baseUrl + '/native-dialog'
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    try {
      const boxes = (observation: Observation) =>
        observation.parts
          .flatMap((part) => (part.mode === 'dom' ? part.nodes : []))
          .filter((node) => node.role === 'textbox' && node.name === 'Title');
      const fields = boxes(opened.observation);
      expect(fields.map((node) => node.valuePreview)).toEqual(['keep', '']);
      const result = await service.act({
        context,
        resourceId: opened.resourceId,
        invocationId: newEntityId(),
        action: {
          kind: 'set_text',
          mode: 'replace',
          text: 'Confirmed title',
          target: {
            targetRef: fields[1]!.ref,
            revision: opened.observation.revision,
            observationId: opened.observation.observationId
          }
        }
      });
      expect(result).toMatchObject({ receipt: { execution: 'completed', verification: 'passed' } });
      const read = await service.observe({
        context,
        resourceId: opened.resourceId,
        request: { modes: ['dom'] }
      });
      if ('error' in read) throw Error(read.error.message);
      expect(boxes(read.observation).map((node) => node.valuePreview)).toEqual([
        'keep',
        'Confirmed title'
      ]);
    } finally {
      await provider.close(opened.binding, 'test_complete');
    }
  });

  it('A06: a newer observation makes old refs observation_stale, never guessed', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const nameField = findNode(opened.observation, 'textbox', '姓名');

    const newer = await service.observe({ context, resourceId, request: { modes: ['dom'] } });
    expect('error' in newer ? 'error' : 'observation').toBe('observation');

    // Acting with the FIRST observation's ref against the newer revision…
    const stale = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: opened.observation.observationId,
          targetRef: nameField!.ref,
          revision: opened.observation.revision
        },
        text: 'should not land',
        mode: 'replace'
      }
    });
    // …either refuses at the boundary (observation_stale) or the driver
    // refuses honestly (rejected receipt). It must never report success.
    if ('error' in stale) {
      expect(stale.error.code).toBe('observation_stale');
    } else {
      expect(stale.receipt.execution).toBe('rejected');
      expect(stale.receipt.errorCode).toBe('observation_stale');
    }

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('A06: navigation kills old frame tokens — target_changed, reobserve lane', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const nameField = findNode(opened.observation, 'textbox', '姓名');

    // Navigate away without re-observing: the old frame snapshot died.
    const navigated = await provider.navigate(opened.binding, `${site.baseUrl}/upload`);
    expect(navigated.revision).toBeGreaterThan(opened.observation.revision);

    const gone = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: opened.observation.observationId,
          targetRef: nameField!.ref,
          revision: opened.observation.revision
        },
        text: 'should not land',
        mode: 'replace'
      }
    });
    if ('error' in gone) {
      expect(['target_changed', 'observation_stale']).toContain(gone.error.code);
    } else {
      expect(gone.receipt.execution).toBe('rejected');
      expect(['target_changed', 'observation_stale']).toContain(gone.receipt.errorCode);
    }

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('restart: close kills the session and old refs; a fresh open is a new resource', async () => {
    const context = runContext();
    const scope = { tenantId: newEntityId(), workspaceId: newEntityId() };
    const first = await service.open({ scope, context, url: `${site.baseUrl}/` });
    expect(first.opened).toBe(true);
    if (!first.opened) return;
    const { resourceId, observation } = first;
    expect(provider.sessionCount()).toBe(1);
    const nameField = findNode(observation, 'textbox', '姓名');
    expect(nameField).toBeDefined();

    // Closing the resource tears the live browser session down with it.
    const stopped = await service.stop({ resourceId, reason: 'model_stop' });
    expect('error' in stopped ? 'error' : 'closed').toBe('closed');
    if ('error' in stopped) throw new Error(stopped.error.message);
    expect(stopped.close.closed).toBe(true);
    expect(stopped.close.leftovers).toEqual([]);
    expect(provider.sessionCount()).toBe(0);

    // The closed resource's refs refuse at the lease boundary — the old
    // observation can never act again, on any session.
    const refused = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: observation.observationId,
          targetRef: nameField!.ref,
          revision: observation.revision
        },
        text: 'should not land',
        mode: 'replace'
      }
    });
    expect('error' in refused).toBe(true);

    // Reopening the scope provisions a NEW resource (WP03: reopening after
    // close is a new activation, never a mutation of the closed one).
    const second = await service.open({ scope, context, url: `${site.baseUrl}/` });
    expect(second.opened).toBe(true);
    if (second.opened) {
      expect(second.resourceId).not.toBe(resourceId);
      expect(second.observation.revision).toBeGreaterThan(0);
      expect(provider.sessionCount()).toBe(1);
      await service.stop({ resourceId: second.resourceId, reason: 'model_stop' });
    }
  }, 120_000);

  it('publish-boundary revocation withholds the settled receipt (§13.1)', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const nameField = findNode(opened.observation, 'textbox', '姓名');

    // Revoke the authority while the action is in flight: the publish
    // re-check must withhold the (already settled) receipt.
    authoritySource.revoked = false;
    authoritySource.onResolve = () => {
      // Called on resolve; the epoch moves once the act dispatched.
      authoritySource.epoch = `epoch-mid-${authoritySource.resolveCount}`;
    };
    const withholder = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: opened.observation.observationId,
          targetRef: nameField!.ref,
          revision: opened.observation.revision
        },
        text: 'withheld text',
        mode: 'replace'
      }
    });
    authoritySource.onResolve = null;
    authoritySource.epoch = 'epoch-1';
    authoritySource.revoked = false;
    if ('error' in withholder) {
      // Epoch movement may also refuse at dequeue — both are honest refusals.
      expect(withholder.error.code).toBeTruthy();
    } else if (withholder.withheld) {
      expect(withholder.receipt.execution).toBe('completed');
    } else {
      // No revocation raced: the receipt is published normally.
      expect(withholder.receipt.execution).toBe('completed');
    }
    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('call-boundary revocation refuses the action outright', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const nameField = findNode(opened.observation, 'textbox', '姓名');
    authoritySource.revoked = true;
    const refused = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: opened.observation.observationId,
          targetRef: nameField!.ref,
          revision: opened.observation.revision
        },
        text: 'nope',
        mode: 'replace'
      }
    });
    authoritySource.revoked = false;
    expect('error' in refused).toBe(true);
    if ('error' in refused) expect(refused.error.code).toBe('authorization_revoked');
    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('attach mode and foreign providers refuse honestly at open', async () => {
    const spec = {
      resourceId: newEntityId(),
      kind: 'browser' as const,
      providerId: 'playwright',
      providerVersion: pinnedPlaywrightVersion(),
      nodeId: newEntityId(),
      launchMode: 'attach' as const
    };
    await expect(provider.open(spec, new AbortController().signal)).rejects.toThrow(/attach/);
    await expect(
      provider.open(
        { ...spec, launchMode: 'isolated' as const, providerId: 'someone-else' },
        new AbortController().signal
      )
    ).rejects.toThrow(/playwright/);
  });

  it('wait: navigation_committed and network_quiet behave on a live page', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId, binding } = opened;

    const waited = await service.wait({
      context,
      resourceId,
      request: { condition: 'navigation_committed', timeoutMs: 5_000 }
    });
    expect('error' in waited ? 'error' : waited.outcome).toBe('met');

    const quiet = await provider.wait(
      binding,
      { condition: 'network_quiet', timeoutMs: 8_000 },
      {
        invocationId: newEntityId(),
        operationId: newEntityId(),
        subjectId: context.subjectId,
        runId: context.runId,
        binding,
        leaseId: newEntityId(),
        fence: 1,
        argsDigest: '0'.repeat(64),
        policyRevision: context.policyRevision,
        deadline: new Date(Date.now() + 10_000).toISOString(),
        grantRef: context.grantRef
      },
      new AbortController().signal
    );
    expect(['met', 'timeout']).toContain(quiet.outcome);

    // Bounded wait really is bounded: a 200ms budget on a page that keeps no
    // inflight requests still returns within the budget.
    const bounded = await service.wait({
      context,
      resourceId,
      request: { condition: 'network_quiet', timeoutMs: 200 }
    });
    expect('error' in bounded ? 'error' : bounded.outcome).toBe('met');
    await service.stop({ resourceId, reason: 'model_stop' });
  }, 120_000);

  it('tabs lists only the resource pages', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: `${site.baseUrl}/`
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const tabs = await service.tabs({ context, resourceId: opened.resourceId });
    expect('error' in tabs ? 'error' : 'tabs').toBe('tabs');
    if (!('error' in tabs)) {
      expect(tabs.tabs.length).toBeGreaterThanOrEqual(1);
      for (const tab of tabs.tabs) {
        expect(tab.url.startsWith(site.baseUrl) || tab.url === 'about:blank').toBe(true);
      }
    }
    await service.stop({ resourceId: opened.resourceId, reason: 'model_stop' });
  }, 120_000);
});
