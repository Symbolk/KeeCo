import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemoryInteractionStore, InteractionAuthority } from '@keeco/interaction-runtime';
import type { Observation, WaitRequest } from '@keeco/interaction-contracts';
import type { OwnedAttachmentPort } from '@keeco/interaction-runtime';
import {
  McpBrowserProvider,
  parseTabList,
  PLAYWRIGHT_MCP_PROVIDER_ID
} from '@keeco/browser-use-mcp';
import { BrowserUseService, type RunContext } from '@keeco/browser-use';
import { FAKE_AUTHORITY_ACCOUNT, FakeAuthoritySource } from './helpers/browser-site.js';
import {
  ACTIVATION_PRINCIPAL,
  browserMcpStdioFixture,
  type FixturePage
} from '../fixtures/browser-mcp-host/helpers.js';

/**
 * WP09 step 1 — the stateful Playwright MCP provider against the fake MCP
 * host's stdio child (page state machine), driven through the REAL
 * composition: the production `createNodeProcessHost`, the platform
 * `McpClientRuntime` stateful session machinery (per-message authority,
 * intent idempotency, serialized admission), the real BrowserUseService
 * (resources/leases/operations/authority) and the in-memory owned attachment
 * port. This is the "same contract suite as the SDK provider" acceptance:
 * identical Observation / ActionReceipt / WaitResult shapes and refusal
 * semantics — the honest differences (verification downgrades where the MCP
 * face has no read-back) are asserted explicitly, never glossed over.
 */

const FORM_URL = 'https://form.test/form';

describe('WP09 MCP provider (stateful session contract suite)', () => {
  let fixture: Awaited<ReturnType<typeof browserMcpStdioFixture>>;
  let provider: McpBrowserProvider;
  let store: InMemoryInteractionStore;
  let service: BrowserUseService;
  /** In-memory owned attachment port + the bytes it holds (assertion side). */
  let attachments: OwnedAttachmentPort;
  let attachmentBytes: Map<string, { bytes: Uint8Array; mimeType: string; digest: string }>;
  const closers: Array<() => Promise<void>> = [];

  beforeAll(async () => {
    fixture = await browserMcpStdioFixture();
    attachmentBytes = new Map();
    attachments = {
      write: async (input) => {
        const attachmentId = newEntityId();
        attachmentBytes.set(attachmentId, {
          bytes: input.bytes,
          mimeType: input.mimeType,
          digest: input.digest
        });
        return { attachmentId };
      },
      open: async (input) => {
        const found = attachmentBytes.get(input.attachmentId);
        return found
          ? { bytes: found.bytes, mimeType: found.mimeType, digest: found.digest }
          : { refused: 'not-found' as const };
      }
    };
    provider = new McpBrowserProvider({
      runtime: fixture.runtime,
      connection: fixture.connection,
      attachments,
      activationPrincipal: ACTIVATION_PRINCIPAL,
      providerVersion: '0.0.83'
    });
    store = new InMemoryInteractionStore();
    service = new BrowserUseService({
      store,
      provider,
      authority: new InteractionAuthority({ source: new FakeAuthoritySource() }),
      node: { nodeId: newEntityId(), authorityDomain: 'wp09-mcp-test' }
    });
  });

  afterAll(async () => {
    await provider.dispose();
    for (const close of closers.reverse()) await close();
    await fixture.close();
  });

  function runContext(): RunContext {
    return {
      runId: newEntityId(),
      accountId: FAKE_AUTHORITY_ACCOUNT,
      policyRevision: 'policy-wp05',
      grantRef: 'grant-wp05'
    };
  }

  /** The child's persisted page state (it exists once the open navigates). */
  async function page(): Promise<FixturePage> {
    const state = await fixture.page();
    if (!state) throw new Error('fixture page state not written yet');
    return state;
  }

  /** Find one node by role+name in a DOM observation part. */
  function findNode(
    observation: Observation,
    role: string,
    name?: string
  ): { ref: string; actionable: boolean } | undefined {
    for (const part of observation.parts) {
      if (part.mode !== 'dom') continue;
      for (const node of part.nodes)
        if (node.role === role && (name === undefined || node.name === name))
          return { ref: node.ref, actionable: node.actionable };
    }
    return undefined;
  }

  it('describes the honest MCP capability subset', async () => {
    const capabilities = await provider.describe();
    expect(capabilities.available).toBe(true);
    expect(capabilities.providerId).toBe(PLAYWRIGHT_MCP_PROVIDER_ID);
    expect(capabilities.providerVersion).toBe('0.0.83');
    expect(capabilities.protocolVersion).toEqual({ major: 1, minor: 0 });
    expect(capabilities.actions).toEqual(['activate', 'set_text', 'select', 'key']);
    expect(capabilities.observationModes).toEqual(['dom', 'image']);
    expect(capabilities.fileTransfer).toEqual({ download: false, upload: true });
    expect(capabilities.viewTransports).toEqual(['none']);
    expect(capabilities.permissionStates).toEqual([
      { permission: 'screen_capture', state: 'not_applicable' }
    ]);
  });

  it('open → observe → act: set_text/select/activate over ONE stdio child', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const resourceId = opened.resourceId;

    // The service navigated to the requested URL before the first snapshot.
    expect(opened.navigation?.url).toBe(FORM_URL);
    expect(opened.navigation?.revision).toBeGreaterThan(0);
    expect((await page()).url).toBe(FORM_URL);
    expect((await page()).navigations).toBe(1);

    // First observation: same WP02 shape as the SDK provider — dom part,
    // bounded nodes, actionable flags, positive revision.
    expect(opened.observation.parts.length).toBeGreaterThan(0);
    expect(opened.observation.revision).toBeGreaterThan(0);
    const nameField = findNode(opened.observation, 'textbox', '名前');
    const colorSelect = findNode(opened.observation, 'combobox', '色');
    const submitButton = findNode(opened.observation, 'button', '提出');
    expect(nameField).toBeDefined();
    expect(colorSelect).toBeDefined();
    expect(submitButton).toBeDefined();
    expect(nameField!.actionable).toBe(true);
    expect(findNode(opened.observation, 'heading', '表单')!.actionable).toBe(false);

    // set_text — completed, honestly downgraded vs the SDK provider: the MCP
    // tool face has no read-back, so effect stays 'possible' and verification
    // 'not_checked' (the SDK adapter would confirm and pass here).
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
        text: 'KeeCo WP09',
        mode: 'replace'
      }
    });
    expect('error' in typed ? typed.error : typed.receipt.execution).toBe('completed');
    if ('receipt' in typed) {
      expect(typed.receipt.effect).toBe('possible');
      expect(typed.receipt.verification).toBe('not_checked');
    }

    // select — same discipline, still on the SAME observation (consecutive
    // actions from one observation stay valid until a new one supersedes it).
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

    // Re-observe (A03: one activation serves many turns) and activate.
    const reobserved = await service.observe({ context, resourceId, request: { modes: ['dom'] } });
    expect('error' in reobserved ? 'error' : 'observation').toBe('observation');
    if ('observation' in reobserved) {
      const activation = await store.currentActivation(resourceId);
      expect(activation?.id).toBe(opened.binding.activationId);
      const buttonNow = findNode(reobserved.observation, 'button', '提出');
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

    // The effect is real in the page state machine: submitted page visible.
    expect((await page()).clicks).toContain('提出');
    const read = await service.read({ context, resourceId });
    expect('error' in read ? 'error' : 'text').toBe('text');
    if (!('error' in read)) expect(read.text).toContain('完了');

    // STATEFUL acceptance: the whole resource lifetime — session open,
    // catalog list, navigate, snapshots, three actions, read — rode ONE
    // spawned child (per-call transport would have spawned per call).
    expect(fixture.stats().spawned).toBe(1);

    const stopped = await service.stop({ resourceId, reason: 'model_stop' });
    expect('error' in stopped ? 'error' : 'closed').toBe('closed');
    if ('error' in stopped) throw new Error(stopped.error.message);
    expect(stopped.close.closed).toBe(true);
    expect(stopped.close.leftovers).toEqual([]);
    expect(provider.sessionCount()).toBe(0);
    // The child is confirmed exited — the host's kill discipline, not a hope.
    expect(fixture.stats().exited).toBe(1);
  }, 20_000);

  it('A06: superseded observations and navigation kill old refs pre-flight', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const nameField = findNode(opened.observation, 'textbox', '名前');

    // A newer observation with the SAME revision supersedes by identity.
    const newer = await service.observe({ context, resourceId, request: { modes: ['dom'] } });
    expect('error' in newer).toBe(false);
    const staleId = await service.act({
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
    expect('error' in staleId ? staleId.error : staleId.receipt.execution).toBe('rejected');
    if ('receipt' in staleId) expect(staleId.receipt.errorCode).toBe('target_changed');

    // Navigation out-of-band: the old page's refs die pre-flight, the server
    // never sees them (no tool-error lane for a stale target).
    if ('observation' in newer) {
      const navigated = await provider.navigate(opened.binding, 'https://form.test/other');
      expect(navigated.revision).toBeGreaterThan(newer.observation.revision);
      const gone = await service.act({
        context,
        resourceId,
        invocationId: newEntityId(),
        action: {
          kind: 'set_text',
          target: {
            observationId: newer.observation.observationId,
            targetRef: nameField!.ref,
            revision: newer.observation.revision
          },
          text: 'should not land',
          mode: 'replace'
        }
      });
      expect('error' in gone ? gone.error : gone.receipt.execution).toBe('rejected');
      if ('receipt' in gone) expect(gone.receipt.errorCode).toBe('target_changed');
    }

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('honest refusals: undeclared kinds, append typing and ax mode never execute', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const clicksBefore = (await page()).clicks.length;
    const target = (observation: Observation, ref: string) => ({
      observationId: observation.observationId,
      targetRef: ref,
      revision: observation.revision
    });

    // Coordinate kinds are not in this provider's declared actions — the
    // service refuses at admission, before any provider code runs.
    for (const action of [
      {
        kind: 'scroll' as const,
        target: target(opened.observation, 's1e0'),
        axis: 'y' as const,
        delta: -120
      },
      {
        kind: 'pointer' as const,
        target: target(opened.observation, 's1e0'),
        frameRef: 'frame-x',
        transformRevision: opened.observation.revision,
        x: 10,
        y: 10,
        action: 'click' as const
      },
      {
        kind: 'drag' as const,
        target: target(opened.observation, 's1e0'),
        frameRef: 'frame-x',
        transformRevision: opened.observation.revision,
        from: { x: 1, y: 1 },
        to: { x: 2, y: 2 }
      }
    ]) {
      const refused = await service.act({
        context,
        resourceId,
        invocationId: newEntityId(),
        action
      });
      expect('error' in refused).toBe(true);
      if ('error' in refused) expect(refused.error.code).toBe('capability_unavailable');
    }

    // append typing IS a declared action — the provider itself refuses it as
    // a settled receipt (rejected, effect none, nothing dispatched).
    const appended = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: target(opened.observation, 's1e2'),
        text: 'append is unsupported',
        mode: 'append'
      }
    });
    expect('error' in appended ? appended.error : appended.receipt.execution).toBe('rejected');
    if ('receipt' in appended) {
      expect(appended.receipt.errorCode).toBe('capability_unavailable');
      expect(appended.receipt.effect).toBe('none');
    }
    // Nothing reached the page across every refusal lane above.
    expect((await page()).clicks).toHaveLength(clicksBefore);

    // ax mode is not served by this provider.
    const axMode = await service.observe({ context, resourceId, request: { modes: ['ax'] } });
    expect('error' in axMode).toBe(true);
    if ('error' in axMode) expect(axMode.error.message).toMatch(/capability_unavailable/);

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('key sequences press each token as its own ledger intent, in order', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const nameField = findNode(opened.observation, 'textbox', '名前');

    const pressed = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'key',
        target: {
          observationId: opened.observation.observationId,
          targetRef: nameField!.ref,
          revision: opened.observation.revision
        },
        keys: ['Control+a', 'Enter']
      }
    });
    expect('error' in pressed ? pressed.error : pressed.receipt.execution).toBe('completed');
    // Both tokens executed in order — index-suffixed callIds; a collapsed
    // callId would replay the first press and record only one.
    expect((await page()).keys).toEqual(['Control+a', 'Enter']);

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('wait: met and timeout through text conditions, other conditions refuse', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId, binding } = opened;

    // Submit the form, then reobserve so wait can resolve names.
    const submit = findNode(opened.observation, 'button', '提出')!;
    const clicked = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'activate',
        target: {
          observationId: opened.observation.observationId,
          targetRef: submit.ref,
          revision: opened.observation.revision
        }
      }
    });
    expect('error' in clicked ? clicked.error : clicked.receipt.execution).toBe('completed');
    const after = await service.observe({ context, resourceId, request: { modes: ['dom'] } });
    expect('error' in after).toBe(false);
    if ('observation' in after) {
      const doneHeading = findNode(after.observation, 'heading', '完了')!;
      const thanks = findNode(after.observation, 'generic', 'ありがとう')!;

      const met = await service.wait({
        context,
        resourceId,
        request: {
          condition: 'target_visible',
          target: {
            observationId: after.observation.observationId,
            targetRef: thanks.ref,
            revision: after.observation.revision
          },
          timeoutMs: 2_000
        }
      });
      expect('error' in met ? 'error' : met.outcome).toBe('met');

      // 完了 is still present — waiting for it to be GONE times out honestly.
      const notGone = await service.wait({
        context,
        resourceId,
        request: {
          condition: 'target_gone',
          target: {
            observationId: after.observation.observationId,
            targetRef: doneHeading.ref,
            revision: after.observation.revision
          },
          timeoutMs: 300
        }
      });
      expect('error' in notGone ? 'error' : notGone.outcome).toBe('timeout');
    }

    // Conditions the tool face cannot express refuse outright.
    await expect(
      provider.wait(
        binding,
        { condition: 'navigation_committed', timeoutMs: 1_000 } as WaitRequest,
        {
          invocationId: newEntityId(),
          operationId: newEntityId(),
          accountId: context.accountId,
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
      )
    ).rejects.toThrow(/capability_unavailable/);

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('tabs reflect navigation; repeated activation-scope reads never replay', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;

    const tabs = await service.tabs({ context, resourceId });
    expect('error' in tabs ? 'error' : 'tabs').toBe('tabs');
    if (!('error' in tabs)) {
      expect(tabs.tabs.length).toBeGreaterThanOrEqual(1);
      expect(tabs.tabs[0]!.url).toBe(FORM_URL);
    }

    // Navigate, then list tabs again: the SECOND tabs call must EXECUTE (its
    // callId advances) — a collapsed activation callId would replay the
    // navigate record and fail to parse a tab list out of it.
    await provider.navigate(opened.binding, 'https://form.test/other');
    const afterNavigate = await service.tabs({ context, resourceId });
    expect('error' in afterNavigate ? 'error' : 'tabs').toBe('tabs');
    if (!('error' in afterNavigate))
      expect(afterNavigate.tabs[0]!.url).toBe('https://form.test/other');

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('image observations land as bounded attachments with header-verified dimensions', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;

    const combined = await service.observe({
      context,
      resourceId,
      request: { modes: ['dom', 'image'] }
    });
    expect('error' in combined).toBe(false);
    if ('observation' in combined) {
      const imagePart = combined.observation.parts.find((part) => part.mode === 'image');
      expect(imagePart).toBeDefined();
      if (imagePart && imagePart.mode === 'image') {
        // Dimensions parsed from the PNG header, not self-reported metadata.
        expect(imagePart.widthPx).toBe(1);
        expect(imagePart.heightPx).toBe(1);
        expect(imagePart.mimeType).toBe('image/png');
        expect(imagePart.transform.capturedWidthPx).toBe(1);
        expect(imagePart.transform.scale).toBe(1);
        // The bytes really landed in the owned attachment store.
        const stored = attachmentBytes.get(imagePart.attachmentRef);
        expect(stored).toBeDefined();
        expect(stored!.digest.startsWith('sha256:')).toBe(true);
        expect(stored!.bytes.byteLength).toBe(imagePart.byteSize);
      }
      expect(combined.observation.parts).toHaveLength(2);
    }

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('upload stages the attachment as a real temp file the server can read', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;
    const fileInput = findNode(opened.observation, 'textbox', 'ファイル')!;

    const payload = new TextEncoder().encode('KeeCo WP09 upload fixture');
    const written = await attachments.write({
      ownerAccountId: context.accountId,
      runId: context.runId,
      mimeType: 'application/octet-stream',
      byteSize: payload.byteLength,
      digest: 'sha256:fixture',
      bytes: payload
    });
    const uploadsBefore = (await page()).uploads.length;

    const uploaded = await service.upload({
      context,
      resourceId,
      attachmentId: written.attachmentId,
      targetRef: fileInput.ref,
      observationRevision: opened.observation.revision
    });
    expect('error' in uploaded).toBe(false);
    // The server verified the staged path exists and read its true size.
    const state = await page();
    expect(state.uploads).toHaveLength(uploadsBefore + 1);
    expect(state.uploads.at(-1)!.size).toBe(payload.byteLength);
    expect(state.chooserOpen).toBe(false);

    // A target revision that never was refuses pre-flight.
    const stale = await service.upload({
      context,
      resourceId,
      attachmentId: written.attachmentId,
      targetRef: fileInput.ref,
      observationRevision: opened.observation.revision + 999
    });
    expect('error' in stale).toBe(true);
    if ('error' in stale) expect(stale.error.code).toBe('target_changed');

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('files and diagnostics answer honestly (no downloads; console/network when served)', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId } = opened;

    const files = await service.files({ context, resourceId });
    if ('error' in files) throw new Error(files.error.message);
    expect(files.deliveries).toEqual([]);

    const diagnostics = await service.diagnostics({ context, resourceId });
    if ('error' in diagnostics) throw new Error(diagnostics.error.message);
    expect(diagnostics.console.length).toBe(2);
    expect(String(diagnostics.console[0])).toContain('console: page-log-1');
    expect(diagnostics.network.length).toBe(2);

    await service.stop({ resourceId, reason: 'model_stop' });
  }, 20_000);

  it('catalog drift refuses the whole open and leaves no session behind', async () => {
    for (const [catalog, marker] of [
      ['missing-tool', 'browser_wait_for'],
      ['extra-required', 'browser_click']
    ] as const) {
      const drift = await browserMcpStdioFixture(catalog);
      closers.push(() => drift.close());
      const driftProvider = new McpBrowserProvider({
        runtime: drift.runtime,
        connection: drift.connection,
        attachments: {
          write: async () => ({ attachmentId: newEntityId() }),
          open: async () => ({ refused: 'not-found' as const })
        },
        activationPrincipal: ACTIVATION_PRINCIPAL,
        providerVersion: '0.0.83'
      });
      const driftService = new BrowserUseService({
        store: new InMemoryInteractionStore(),
        provider: driftProvider,
        authority: new InteractionAuthority({ source: new FakeAuthoritySource() }),
        node: { nodeId: newEntityId(), authorityDomain: 'wp09-mcp-drift' }
      });
      const refused = await driftService.open({
        scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
        context: runContext(),
        url: FORM_URL
      });
      expect(refused.opened).toBe(false);
      if (refused.opened) return;
      // The refusal names the drifted tool — an operator can act on it.
      expect(refused.error.message).toMatch(new RegExp(marker));
      expect(refused.error.message).toMatch(/provider-open-failed/);
      // The half-opened stateful session was closed again, not leaked.
      expect(driftProvider.sessionCount()).toBe(0);
      await driftProvider.dispose();
    }
  }, 20_000);

  it('acting after close refuses at the lease boundary', async () => {
    const context = runContext();
    const opened = await service.open({
      scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
      context,
      url: FORM_URL
    });
    expect(opened.opened).toBe(true);
    if (!opened.opened) return;
    const { resourceId, observation } = opened;
    const nameField = findNode(observation, 'textbox', '名前');
    await service.stop({ resourceId, reason: 'model_stop' });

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
  }, 20_000);
});

describe('parseTabList — the REAL @playwright/mcp 0.0.83 Markdown format (④-3)', () => {
  it('parses renderTabsMarkdown lines: (current) marks the active tab', () => {
    const text = [
      '- 0: (current) [KeeCo WP05 site](http://127.0.0.1:51730/)',
      '- 1: [Other page](https://example.test/other) [crashed]'
    ].join('\n');
    expect(parseTabList(text)).toEqual([
      { index: 0, active: true, url: 'http://127.0.0.1:51730/', title: 'KeeCo WP05 site' },
      { index: 1, active: false, url: 'https://example.test/other', title: 'Other page' }
    ]);
  });

  it('still parses the fixture JSON and the legacy line format', () => {
    expect(parseTabList('[{"index":0,"active":true,"url":"u","title":"t"}]')).toEqual([
      { index: 0, active: true, url: 'u', title: 't' }
    ]);
    expect(parseTabList('0* http://a.test - Title')).toEqual([
      { index: 0, active: true, url: 'http://a.test', title: 'Title' }
    ]);
    // The empty-catalog placeholder the real server emits for zero tabs.
    expect(parseTabList('No open tabs. Navigate to a URL to create one.')).toEqual([]);
  });
});
