import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { execPath } from 'node:process';
import {
  createNodeProcessHost,
  McpBoundaryError,
  type InstalledMcpOwner,
  type NodeProcessHostHandle
} from '@keeco/protocol-mcp';
import { startMcpDshToolSync } from '@keeco/execution-plane';
import {
  COMPONENT_ID,
  actor,
  approveConnection,
  buildSupply,
  harness,
  installPackage,
  invocationFor,
  principal,
  snapshotOf,
  type Harness
} from './fixtures/mcp-installed/helpers.js';

// Regression suite for the stdio half of the
// installed-MCP owner: approval of an operator-vouched executable identity
// (endpoint fields must be empty, the sealed material is the child's ENTIRE
// environment), fail-closed activation without a composed process host, a
// real stdio child serving real tools, and revocation that releases the
// binding, confirms the child exited and drops the model-visible tool
// registration IMMEDIATELY (the DSH sync is kicked by onCatalogChange, not a
// poll). The host-level sealed-environment rule is covered by
// tests/p13-mcp-process-host.test.ts; here the child is the real fixture MCP
// stdio server from tests/fixtures/mcp-host/server.mjs.

const text = (result: unknown): string =>
  JSON.stringify((result as { content: { text?: string }[] }).content.map((c) => c.text));
const code = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'fulfilled';
  } catch (error) {
    if (error instanceof McpBoundaryError) return error.code;
    return (error as { code?: string }).code ?? (error as Error).message;
  }
};

/** The composition root's approved executable: node running the stdio fixture server. */
const stdioServerEntry = fileURLToPath(new URL('./fixtures/mcp-host/server.mjs', import.meta.url));
const advertisedTools = ['echo/a:b.c', 'confirm', 'progress', 'hang', 'error'];
const composeHost = (): NodeProcessHostHandle =>
  createNodeProcessHost({
    executables: { 'mcp-fixture': { entry: execPath, args: [stdioServerEntry, 'stdio'] } },
    killGraceMs: 1_000
  });

/** Install the stdio-declaring package and approve it as an executable identity. */
const approveStdio = async (
  h: Harness,
  overrides: Partial<Parameters<InstalledMcpOwner['approve']>[0]> = {}
): Promise<Awaited<ReturnType<typeof installPackage>>> => {
  const { revision, row } = await installPackage(h, buildSupply('', { transport: 'stdio' }), {
    delivery: 'stdio-delivery',
    install: 'stdio-install'
  });
  await approveConnection(h, row, revision, '', {
    addresses: [],
    allowPrivateNetwork: false,
    headers: {},
    environment: { MCP_STDIO_LEASED: 'sealed-environment-value' },
    ...overrides
  });
  return { revision, row };
};

describe('installed MCP owner: stdio approvals (B06/V89)', () => {
  let h: Harness;
  let host: NodeProcessHostHandle;
  let catalogChanges: number;
  /** Production wiring shape: catalog changes kick whatever projection is hooked (the DSH sync). */
  let catalogHook: () => void;
  beforeEach(() => {
    host = composeHost();
    catalogChanges = 0;
    catalogHook = () => undefined;
    h = harness({
      limits: { timeoutMs: 5_000, closeTimeoutMs: 2_000 },
      host,
      onCatalogChange: () => {
        catalogChanges += 1;
        catalogHook();
      }
    });
  });
  afterEach(async () => {
    await h.owner.close().catch(() => undefined);
  });

  it('approves an executable identity only with empty endpoint fields and a sealed environment map', async () => {
    const { revision, row } = await installPackage(h, buildSupply('', { transport: 'stdio' }), {
      delivery: 'stdio-delivery',
      install: 'stdio-install'
    });
    // Endpoint material on a stdio approval is refused outright.
    await expect(
      approveConnection(h, row, revision, 'http://127.0.0.1:9/mcp')
    ).rejects.toMatchObject({ code: 'endpoint_not_approved' });
    await expect(
      approveConnection(h, row, revision, '', { addresses: ['127.0.0.1'] })
    ).rejects.toMatchObject({ code: 'endpoint_not_approved' });
    await expect(
      approveConnection(h, row, revision, '', { allowPrivateNetwork: true })
    ).rejects.toMatchObject({ code: 'endpoint_not_approved' });
    // The stdio seal is the environment; wire headers stay http-only.
    await expect(
      approveConnection(h, row, revision, '', {
        addresses: [],
        allowPrivateNetwork: false,
        environment: { MCP_STDIO_LEASED: 'x' },
        headers: { Authorization: 'Bearer no' }
      })
    ).rejects.toMatchObject({ code: 'credential_header_forbidden' });
    await expect(
      approveConnection(h, row, revision, '', {
        addresses: [],
        allowPrivateNetwork: false,
        headers: {},
        environment: { '1BAD_NAME': 'x' }
      })
    ).rejects.toMatchObject({ code: 'credential_header_forbidden' });
    await expect(
      approveConnection(h, row, revision, '', {
        addresses: [],
        allowPrivateNetwork: false,
        headers: {},
        environment: { MCP_STDIO_LEASED: 'line1\r\nline2' }
      })
    ).rejects.toMatchObject({ code: 'credential_header_forbidden' });
    // The valid stdio approval records the declared transport identity.
    const approved = await approveConnection(h, row, revision, '', {
      addresses: [],
      allowPrivateNetwork: false,
      headers: {},
      environment: { MCP_STDIO_LEASED: 'sealed-environment-value' },
      tools: ['echo/a:b.c']
    });
    expect(approved).toMatchObject({
      url: '',
      addresses: [],
      allowPrivateNetwork: false,
      transport: { kind: 'stdio', executableId: 'mcp-fixture', isolationProfile: 'default' }
    });
    // The sealed material never appears in the view.
    expect(JSON.stringify(approved)).not.toContain('sealed-environment-value');
  });

  it('does not import a malformed standard stdio command as an executable component', async () => {
    const supply = buildSupply('', { transport: 'stdio', command: '' });
    expect(supply.components).toEqual([]);
    const { revision, row } = await installPackage(h, supply, {
      delivery: 'stdio-malformed',
      install: 'stdio-malformed'
    });
    await expect(
      approveConnection(h, row, revision, '', {
        addresses: [],
        allowPrivateNetwork: false,
        headers: {}
      })
    ).rejects.toMatchObject({ code: 'component_missing' });
    expect(host.stats().spawned).toBe(0);
  });

  it('fails closed with stdio_host_missing when no process host is composed', async () => {
    const bare = harness({ limits: { timeoutMs: 5_000, closeTimeoutMs: 2_000 } });
    try {
      const { revision, row } = await installPackage(
        bare,
        buildSupply('', { transport: 'stdio' }),
        { delivery: 'stdio-delivery', install: 'stdio-install' }
      );
      await approveConnection(bare, row, revision, '', {
        addresses: [],
        allowPrivateNetwork: false,
        headers: {},
        environment: { MCP_STDIO_LEASED: 'x' },
        tools: ['echo/a:b.c']
      });
      expect(await bare.service.enable(actor, row.id, row.controlVersion)).toMatchObject({
        observedState: 'failed',
        lastError: 'component_failed'
      });
      const snapshot = await bare.service.inspect(actor, row.id);
      expect(snapshot.installation.observedState).toBe('failed');
      expect(snapshot.control.phase).toBe('idle');
      expect(snapshot.control.acquisitions).toEqual([
        expect.objectContaining({ failure: 'host_unavailable', released: true })
      ]);
      expect(bare.owner.readyComponents()).toEqual([]);
      expect(snapshotOf(bare).bindings[0]).toMatchObject({
        state: 'released',
        failure: 'stdio_host_missing'
      });
    } finally {
      await bare.owner.close().catch(() => undefined);
    }
  });

  it('activates a real stdio child from the sealed approval and serves approved tools', async () => {
    const { revision, row } = await approveStdio(h);
    const enabled = await h.service.enable(actor, row.id, row.controlVersion);
    expect(enabled.observedState).toBe('active');
    // The composed host spawned exactly one child for the activation probe.
    expect(host.stats().spawned).toBe(1);
    const served = h.owner.readyComponents();
    expect(served).toHaveLength(1);
    expect(served[0]?.componentId).toBe(COMPONENT_ID);
    expect(served[0]?.tools.map((tool) => tool.name)).toEqual(advertisedTools);
    // The enable transition advanced the control version; the invocation
    // must pin the CURRENT one (the CAS contract authorizeComponent enforces).
    const invocation = invocationFor(row, revision, {
      operations: ['echo/a:b.c'],
      controlVersion: enabled.controlVersion
    });
    const outcome = await h.owner.call(invocation, COMPONENT_ID, 'echo/a:b.c', {
      value: 'stdio-served'
    });
    expect(outcome.record.state).toBe('succeeded');
    expect(text(outcome.record.result)).toContain('stdio-served');
    // A discovered tool outside this invocation's explicit selection is refused before dispatch.
    expect(await code(h.owner.call(invocation, COMPONENT_ID, 'hang', {}))).toBe(
      'tool_not_approved'
    );
  });

  it('keeps a host-selected stateful installation in one child and still enforces revocation', async () => {
    const held = harness({ host, holdSession: () => true, limits: { timeoutMs: 5000 } });
    try {
      const { row, revision } = await approveStdio(held);
      const enabled = await held.service.enable(actor, row.id, row.controlVersion);
      expect(enabled.observedState).toBe('active');
      for (const value of ['one', 'two']) {
        const invocation = invocationFor(enabled, revision, {
          callId: `held-${value}`,
          attemptId: `attempt-${value}`,
          operations: ['echo/a:b.c']
        });
        const result = await held.owner.call(invocation, COMPONENT_ID, 'echo/a:b.c', { value });
        expect(result.record.state).toBe('succeeded');
        expect(text(result.record.result)).toContain(value);
      }
      expect(host.stats()).toEqual({ spawned: 1, exited: 0 });
      held.mcpPermission.allowed = false;
      await expect(
        held.owner.call(invocationFor(enabled, revision), COMPONENT_ID, 'echo/a:b.c', {})
      ).rejects.toThrow();
      expect(host.stats().spawned).toBe(1);
      held.mcpPermission.allowed = true;
      await held.owner.revokeApproval({
        principal,
        installationId: row.id,
        componentId: COMPONENT_ID,
        packageDigest: revision.digest,
        expectedRevision: 1
      });
      expect(held.owner.readyComponents()).toEqual([]);
      expect(host.stats()).toEqual({ spawned: 1, exited: 1 });
    } finally {
      await held.owner.close();
    }
  });

  it('receives list_changed over the approved connection and withdraws its tools on disable', async () => {
    const { row } = await approveStdio(h, {
      profile: '2025-11-25',
      environment: { MCP_FIXTURE_LIST_CHANGED: '1' }
    });
    const enabled = await h.service.enable(actor, row.id, row.controlVersion);
    const names = () => h.owner.readyComponents().flatMap((c) => c.tools.map((t) => t.name));
    expect(names()).toEqual(['first']);
    await vi.waitFor(() => expect(names()).toEqual(['second']), { timeout: 4000 });
    expect(host.stats().spawned).toBe(1);
    await h.service.disable(actor, row.id, enabled.controlVersion);
    expect(names()).toEqual([]);
    expect(host.stats().exited).toBe(host.stats().spawned);
  });

  it('leaves the sole connection available for calls when the peer supports notifications', async () => {
    const limited = harness({ host, limits: { maxConnections: 1, timeoutMs: 5000 } });
    try {
      const { row, revision } = await approveStdio(limited, {
        profile: '2025-11-25',
        environment: { MCP_FIXTURE_LIST_CHANGED: '1' },
        tools: ['first']
      });
      const enabled = await limited.service.enable(actor, row.id, row.controlVersion);
      expect(host.stats()).toEqual({ spawned: 1, exited: 1 });
      const invocation = invocationFor(enabled, revision, { operations: ['first'] });
      const outcome = await limited.owner.call(invocation, COMPONENT_ID, 'first', { value: 'ok' });
      expect(outcome.record.state).toBe('succeeded');
      expect(host.stats().exited).toBe(host.stats().spawned);
    } finally {
      await limited.owner.close();
    }
  });

  it('revocation releases the binding, confirms the child exited and drops the advertised tool immediately', async () => {
    const { revision, row } = await approveStdio(h);
    await h.service.enable(actor, row.id, row.controlVersion);
    expect(h.owner.readyComponents()).toHaveLength(1);
    // The production wiring: catalog changes kick the DSH sync (pollMs 0 = no
    // interval; ONLY the kick re-syncs, so the assertion below proves the
    // immediate path, not a timed poll).
    const registered: string[] = [];
    const disposed: string[] = [];
    const sync = startMcpDshToolSync({
      owner: h.owner,
      register: (definitions) => {
        const names = definitions.map((definition) => definition.name);
        registered.push(...names);
        return () => {
          disposed.push(...names);
        };
      },
      pollMs: 0
    });
    try {
      // Mirror the composition root: from here on, catalog-change
      // notifications drive the sync — the kick, not a poll.
      catalogHook = () => sync.resync();
      sync.resync();
      const expectedNames = advertisedTools.map(
        (name) => `mcp.installed-sample.${COMPONENT_ID}.${name}`
      );
      expect(registered).toEqual(expectedNames);
      const before = catalogChanges;
      const revoked = await h.owner.revokeApproval({
        principal,
        installationId: row.id,
        componentId: COMPONENT_ID,
        packageDigest: revision.digest,
        expectedRevision: 1
      });
      expect(revoked.status).toBe('revoked');
      // onCatalogChange fired for the revocation (not just the sync's own resync).
      expect(catalogChanges).toBeGreaterThan(before);
      // The durable binding is released and the advertisement is empty.
      expect(snapshotOf(h).bindings[0]).toMatchObject({ state: 'released' });
      expect(h.owner.readyComponents()).toEqual([]);
      // The kick re-synced: the tool registration was disposed, not re-registered.
      expect(disposed).toEqual(expectedNames);
      expect(sync.registeredCount).toBe(0);
      // The child is gone and its exit was CONFIRMED — no orphan stdio process.
      expect(host.stats()).toEqual({ spawned: 1, exited: 1 });
      // New calls refuse; the sealed environment is dead with the child.
      const invocation = invocationFor(row, revision, { operations: ['echo/a:b.c'] });
      expect(
        await code(h.owner.call(invocation, COMPONENT_ID, 'echo/a:b.c', { value: 'x' }))
      ).not.toBe('fulfilled');
    } finally {
      sync.stop();
    }
  });
});
