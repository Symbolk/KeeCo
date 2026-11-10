import { afterAll, beforeAll, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  InteractionAuthority,
  type OwnedAttachmentPort
} from '@keeco/interaction-runtime';
import type { Observation } from '@keeco/interaction-contracts';
import { McpBrowserProvider, PLAYWRIGHT_MCP_PROVIDER_ID } from '@keeco/browser-use-mcp';
import { BrowserUseService, type RunContext } from '@keeco/browser-use';
import {
  createNodeProcessHost,
  InMemoryMcpIntentStore,
  McpClientRuntime,
  type ApprovedMcpConnection
} from '@keeco/protocol-mcp';
import { FAKE_AUTHORITY_ACCOUNT, FakeAuthoritySource, startSite } from './helpers/browser-site.js';
import { describeRealMcp, readRealMcpConfig } from '../helpers/real-playwright-mcp.js';

/**
 * Browser Use ④-3 — the REAL @playwright/mcp server (pinned registry
 * reference 0.0.83, scripts/interaction/driver-manifest.json) against the
 * production provider stack: createNodeProcessHost (the CLI as the sole
 * operator-approved executable), McpClientRuntime stateful session,
 * McpBrowserProvider whitelist/mapping and the real BrowserUseService. The
 * browser it drives is the pinned Chrome for Testing build the SDK provider
 * suites already use, headless + --isolated, over a 127.0.0.1 synthetic site.
 *
 * Opt-in like the pg suites: without .local/real-playwright-mcp.json this
 * skips silently — the spike install under .local/spikes/wp09-mcp-real is
 * not a repository dependency and adoption is NOT claimed here. What this
 * suite proves is compatibility: the served catalog passes the whitelist,
 * the snapshot/tab parsers read the real wire formats, actions land on a
 * real page, screenshots are real decodable images, and the whole resource
 * lifetime rides ONE stdio child.
 */

const REAL_EXECUTABLE_ID = 'playwright-mcp-real';

describeRealMcp('Browser Use ④-3 — real @playwright/mcp compatibility', () => {
  let provider: McpBrowserProvider;
  let host: ReturnType<typeof createNodeProcessHost>;
  let store: InMemoryInteractionStore;
  let service: BrowserUseService;
  let attachments: OwnedAttachmentPort;
  let attachmentBytes: Map<string, { bytes: Uint8Array; mimeType: string }>;
  let site: Awaited<ReturnType<typeof startSite>>;
  let version: string;
  const closers: Array<() => Promise<void>> = [];

  beforeAll(async () => {
    const config = readRealMcpConfig();
    version = config.version;
    site = await startSite();
    closers.push(() => site.close());
    // The real CLI as the sole operator-approved executable; headless,
    // in-memory profile, pinned Chrome for Testing — nothing touches the
    // user's browser or profile. The leased environment is explicit and
    // minimal (the host passes exactly this, never a merge).
    host = createNodeProcessHost({
      executables: {
        [REAL_EXECUTABLE_ID]: {
          entry: process.execPath,
          args: [
            config.cliPath,
            '--headless',
            '--isolated',
            '--executable-path',
            config.chromiumPath
          ]
        }
      }
    });
    const connection: ApprovedMcpConnection = {
      id: 'real-playwright-mcp',
      revision: 'r1',
      installationId: 'install-real',
      credentialRef: null,
      // The real 0.0.83 server is built on the official SDK 1.25.2: its
      // protocol ceiling is 2025-11-25 (it answers 2025-11-25 even to an
      // unknown proposal — probed over raw stdio during the ④-3 gate). The
      // runtime's default pin 2026-07-28 therefore cannot negotiate with it;
      // the approved connection record carries the profile explicitly, which
      // is exactly what this field is for.
      profile: '2025-11-25',
      transport: { kind: 'stdio', executableId: REAL_EXECUTABLE_ID, isolationProfile: 'fixture' }
    };
    const runtime = new McpClientRuntime({
      authority: { authorize: async () => connection },
      credentials: {
        resolve: async () => ({
          headers: {},
          environment: {
            HOME: process.env['HOME'] ?? tmpdir(),
            PATH: process.env['PATH'] ?? '',
            TMPDIR: tmpdir()
          },
          sensitiveValues: []
        })
      },
      store: new InMemoryMcpIntentStore(),
      host
    });
    attachmentBytes = new Map();
    attachments = {
      write: async (input) => {
        const attachmentId = newEntityId();
        attachmentBytes.set(attachmentId, { bytes: input.bytes, mimeType: input.mimeType });
        return { attachmentId };
      },
      open: async (input) => {
        const found = attachmentBytes.get(input.attachmentId);
        return found
          ? { bytes: found.bytes, mimeType: found.mimeType, digest: 'unused' }
          : { refused: 'not-found' as const };
      }
    };
    provider = new McpBrowserProvider({
      runtime,
      connection,
      attachments,
      activationPrincipal: {
        tenantId: 'tenant',
        workspaceId: 'workspace',
        subjectId: 'interaction-node',
        subjectKind: 'service',
        source: 'trusted-local'
      },
      providerVersion: version
    });
    store = new InMemoryInteractionStore();
    service = new BrowserUseService({
      store,
      provider,
      authority: new InteractionAuthority({ source: new FakeAuthoritySource() }),
      node: { nodeId: newEntityId(), authorityDomain: 'wp09-mcp-real' }
    });
  });

  afterAll(async () => {
    await provider.dispose();
    for (const close of closers.reverse()) await close();
  });

  function runContext(): RunContext {
    return {
      runId: newEntityId(),
      subjectId: FAKE_AUTHORITY_ACCOUNT,
      policyRevision: 'policy-wp05',
      grantRef: 'grant-wp05'
    };
  }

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

  it(
    'serves the pinned version and a catalog the whitelist accepts',
    { timeout: 60_000 },
    async () => {
      // The open IS the whitelist gate: listTools against the live server,
      // validated against the audited subset — any drift refuses here.
      const context = runContext();
      const opened = await service.open({
        scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
        context,
        url: site.baseUrl
      });
      expect(opened.opened, 'open refused: ' + JSON.stringify(opened)).toBe(true);
      if (!opened.opened) return;
      const resourceId = opened.resourceId;
      try {
        const capabilities = await provider.describe();
        expect(capabilities.providerVersion).toBe(version);
        expect(capabilities.providerId).toBe(PLAYWRIGHT_MCP_PROVIDER_ID);

        // The real server navigated to the synthetic site before the first
        // snapshot (service.open contract) — the tabs face reads it back over
        // the REAL Markdown list format (renderTabsMarkdown). Tab ORDER is
        // the server's business (0.0.83 may keep an initial blank tab
        // first): assert the site's tab is present, not tabs[0].
        expect(opened.navigation?.url).toBe(site.baseUrl);
        const tabsAnswer = await service.tabs({ context, resourceId });
        if ('error' in tabsAnswer) throw new Error(tabsAnswer.error.message);
        const tabs = tabsAnswer.tabs;
        expect(tabs.length).toBeGreaterThan(0);
        expect(
          tabs.some((tab) => tab.url.startsWith(site.baseUrl)),
          `tabs: ${JSON.stringify(tabs)}`
        ).toBe(true);
      } finally {
        // A failed assertion must not leak the resource's stdio child.
        await service.stop({ resourceId, reason: 'model_stop' });
      }
    }
  );

  it(
    'open → observe → act: the real aria snapshot parses; set_text/select/activate/key land',
    { timeout: 60_000 },
    async () => {
      const context = runContext();
      const opened = await service.open({
        scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
        context,
        url: site.baseUrl
      });
      expect(opened.opened, 'open refused: ' + JSON.stringify(opened)).toBe(true);
      if (!opened.opened) return;
      const resourceId = opened.resourceId;
      try {
        await actChain(context, resourceId, opened.observation);
      } finally {
        // A failed assertion must not leak the resource's stdio child.
        await service.stop({ resourceId, reason: 'model_stop' });
      }
    }
  );

  /** Test ②'s body, extracted so the stop-finally wraps every assertion. */
  async function actChain(
    context: RunContext,
    resourceId: string,
    firstObservation: Observation
  ): Promise<void> {
    // The REAL browser_snapshot YAML: roles, quoted names, [ref=eN] handles.
    const nameField = findNode(firstObservation, 'textbox', '姓名');
    const colorSelect = findNode(firstObservation, 'combobox', '颜色');
    const submit = findNode(firstObservation, 'button', '提交');
    expect(nameField).toBeDefined();
    expect(colorSelect).toBeDefined();
    expect(submit).toBeDefined();
    expect(nameField!.actionable).toBe(true);
    expect(submit!.actionable).toBe(true);
    // A heading exists but is not actionable — parser role discipline.
    expect(findNode(firstObservation, 'heading')!.actionable).toBe(false);

    const typed = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'set_text',
        target: {
          observationId: firstObservation.observationId,
          targetRef: nameField!.ref,
          revision: firstObservation.revision
        },
        text: 'KeeCo real mcp',
        mode: 'replace'
      }
    });
    expect('error' in typed ? typed.error.code : typed.receipt.execution).toBe('completed');

    const selected = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'select',
        target: {
          observationId: firstObservation.observationId,
          targetRef: colorSelect!.ref,
          revision: firstObservation.revision
        },
        values: ['blue']
      }
    });
    expect('error' in selected ? selected.error.code : selected.receipt.execution).toBe(
      'completed'
    );

    // key sequence: two real browser_press_key calls in order.
    const pressed = await service.act({
      context,
      resourceId,
      invocationId: newEntityId(),
      action: {
        kind: 'key',
        target: {
          observationId: firstObservation.observationId,
          targetRef: nameField!.ref,
          revision: firstObservation.revision
        },
        keys: ['a', 'Enter']
      }
    });
    expect('error' in pressed ? pressed.error.code : pressed.receipt.execution).toBe('completed');

    // Re-observe on the SAME activation (A03) and activate the real
    // button — the page's own onclick then flips #status.
    const reobserved = await service.observe({
      context,
      resourceId,
      request: { modes: ['dom'] }
    });
    expect('error' in reobserved).toBe(false);
    if ('observation' in reobserved) {
      const submitNow = findNode(reobserved.observation, 'button', '提交');
      expect(submitNow).toBeDefined();
      const clicked = await service.act({
        context,
        resourceId,
        invocationId: newEntityId(),
        action: {
          kind: 'activate',
          target: {
            observationId: reobserved.observation.observationId,
            targetRef: submitNow!.ref,
            revision: reobserved.observation.revision
          }
        }
      });
      expect('error' in clicked ? clicked.error.code : clicked.receipt.execution).toBe('completed');

      // The REAL browser_wait_for face: the still-visible button meets
      // target_visible; waiting for it to be GONE times out honestly.
      const met = await service.wait({
        context,
        resourceId,
        request: {
          condition: 'target_visible',
          target: {
            observationId: reobserved.observation.observationId,
            targetRef: submitNow!.ref,
            revision: reobserved.observation.revision
          },
          timeoutMs: 5_000
        }
      });
      expect('error' in met ? 'error' : met.outcome).toBe('met');
      const notGone = await service.wait({
        context,
        resourceId,
        request: {
          condition: 'target_gone',
          target: {
            observationId: reobserved.observation.observationId,
            targetRef: submitNow!.ref,
            revision: reobserved.observation.revision
          },
          timeoutMs: 300
        }
      });
      expect('error' in notGone ? 'error' : notGone.outcome).toBe('timeout');
    }
  }

  it(
    'observe image: the real screenshot is a decodable PNG attachment',
    { timeout: 60_000 },
    async () => {
      const context = runContext();
      const opened = await service.open({
        scope: { tenantId: newEntityId(), workspaceId: newEntityId() },
        context,
        url: site.baseUrl
      });
      expect(opened.opened, 'open refused: ' + JSON.stringify(opened)).toBe(true);
      if (!opened.opened) return;
      const resourceId = opened.resourceId;
      try {
        const observed = await service.observe({
          context,
          resourceId,
          request: { modes: ['image'] }
        });
        expect('error' in observed, `observe refused: ${JSON.stringify(observed)}`).toBe(false);
        if ('observation' in observed) {
          const part = observed.observation.parts[0]!;
          expect(part.mode).toBe('image');
          if (part.mode === 'image') {
            // decodeBoundedImage proved dimensions — the PNG magic bytes on
            // what reached the attachment port is the independent check.
            expect(part.mimeType).toBe('image/png');
            expect(part.widthPx).toBeGreaterThan(0);
            expect(part.heightPx).toBeGreaterThan(0);
            const stored = attachmentBytes.get(part.attachmentRef);
            expect(stored).toBeDefined();
            const header = Buffer.from(stored!.bytes.subarray(0, 8));
            expect(
              [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => header[i] === b)
            ).toBe(true);
          }
        }
      } finally {
        // A failed assertion must not leak the resource's stdio child.
        await service.stop({ resourceId, reason: 'model_stop' });
      }
    }
  );

  it(
    'statefulness: one stdio child per resource, every child confirmed exited on stop',
    { timeout: 30_000 },
    async () => {
      // The provider opens ONE runtime session — ONE stdio child — per
      // resource (tests ①–③ each opened and stopped one): 3 resources, 3
      // children, not one provider-lifetime child.
      expect(host.stats().spawned).toBe(3);
      // Each test's service.stop closed its session; the host confirms exit
      // via the child's own exit event, which lands asynchronously after the
      // SIGTERM — wait for that confirmation instead of assuming it.
      const deadline = Date.now() + 10_000;
      while (host.stats().exited < host.stats().spawned && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const after = host.stats();
      expect(after.exited).toBe(after.spawned);
      expect(after.exited).toBe(3);
      expect(provider.sessionCount()).toBe(0);
    }
  );
});
