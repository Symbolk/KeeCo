import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { client, methods, ndJsonStream } from '@agentclientprotocol/sdk';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities,
  type ModelClient
} from '@keeco/agent-runtime';
import {
  InMemoryAcpProtocolStore,
  executionPrincipalFromTransport,
  webReadableFromNode,
  webWritableFromNode,
  type AcpAuthorizationPort,
  type AcpObservationSink
} from '@keeco/protocol-acp';
import {
  createAcpServeRole,
  createBoundedDiagnostics,
  redactDiagnosticLine,
  serveAcpOverStdio
} from '../apps/cli/src/acp.js';

/**
 * P25c round 3, item 4 — the pure `keeco acp serve` factories in
 * apps/cli/src/acp.ts: stdout carries PROTOCOL ONLY, diagnostics are
 * bounded and redacted, no environment is read, and a stdio connection
 * REQUIRES a host-minted admission handle (C4). The round trip runs the
 * real SDK client against the agent role over node byte pipes with a
 * deterministic test model.
 */

const DETERMINISTIC_MODEL: ModelClient = {
  id: 'cli-serve-test-model',
  async generate() {
    return { content: 'cli-serve-reply', toolCalls: [] };
  }
};

const AUTHORIZATION: AcpAuthorizationPort = {
  async authenticate() {
    // Deliberately null: with admission wired, metadata NEVER resolves a
    // principal (the handle is the only trusted path).
    return null;
  },
  async authorize() {
    return { allowed: true };
  },
  executionPrincipalOf: executionPrincipalFromTransport
};

function makeServe(admissionTtlMs?: number, observe?: AcpObservationSink) {
  const runStore = new InMemoryRunStore();
  const runService = new AgentRunService({
    store: runStore,
    targets: [new LocalTrustedTarget(DETERMINISTIC_MODEL, builtinTestCapabilities())],
    authority: 'acp-cli-serve-test',
    scope: { tenantId: 'tenant-a', workspaceId: 'ws-1' },
    workerId: 'w1',
    leaseTtlMs: 60_000
  });
  const serve = createAcpServeRole(
    {
      agentInfo: { name: 'keeco-cli', version: '0.0.0' },
      profile: { agentKey: 'cli-serve-test', tools: ['test.echo'], agent: null },
      pollIntervalMs: 20,
      ...(admissionTtlMs !== undefined ? { admissionTtlMs } : {}),
      kickExecution: () => void runService.drain(50)
    },
    {
      authorization: AUTHORIZATION,
      runService,
      runStore,
      protocolStore: new InMemoryAcpProtocolStore(),
      history: null,
      executionScope: { tenantId: 'tenant-a', workspaceId: 'ws-1' },
      ...(observe !== undefined ? { observe } : {})
    }
  );
  return { serve, runService };
}

describe('diagnostics channel: bounded and redacted (stderr only)', () => {
  it('redacts credential-shaped values', () => {
    expect(redactDiagnosticLine('handshake failed authorization=abc123')).toBe(
      'handshake failed authorization=***'
    );
    expect(redactDiagnosticLine('cfg api_key: sk-live-9f1')).toBe('cfg api_key: ***');
    expect(redactDiagnosticLine('session token="raw-token-value" dropped')).toBe(
      'session token=*** dropped'
    );
    expect(redactDiagnosticLine('plain diagnostic without secrets')).toBe(
      'plain diagnostic without secrets'
    );
  });

  it('clips long lines, enforces the total budget, then suppresses', () => {
    const written: string[] = [];
    const diagnostics = createBoundedDiagnostics((line) => written.push(line), {
      totalBudget: 24,
      lineLimit: 10
    });
    diagnostics('a'.repeat(30));
    diagnostics('bbbbbbbbbb');
    diagnostics('never-written');
    diagnostics('also-silent');
    expect(written).toEqual([
      // Long line clipped to the per-line limit (plus the ellipsis).
      `${'a'.repeat(10)}…`,
      'bbbbbbbbbb',
      // Budget exceeded: exactly one notice, then permanent silence.
      'diagnostics budget exhausted; further output suppressed'
    ]);
  });

  it('runs redaction inside the bounded sink (secrets never reach stderr raw)', () => {
    const written: string[] = [];
    const diagnostics = createBoundedDiagnostics((line) => written.push(line));
    diagnostics('credential=super-secret-value');
    expect(written).toEqual(['credential=***']);
  });
});

describe('keeco acp serve over process stdio (agent role, admission required)', () => {
  it('serves a protocol-only stdout round trip: initialize, session, prompt', async () => {
    const { serve } = makeServe();
    const grant = serve.admit({
      kind: 'user',
      id: 'user-alice',
      tenantId: 'tenant-a',
      workspaceId: 'ws-1'
    });
    const agentIn = new PassThrough();
    const agentOut = new PassThrough();
    const stdoutChunks: string[] = [];
    agentOut.on('data', (chunk: Buffer) => stdoutChunks.push(chunk.toString('utf8')));
    const diagnostics: string[] = [];

    const serving = serveAcpOverStdio({
      serve,
      admissionHandle: grant.handle,
      stdin: agentIn,
      stdout: agentOut,
      diagnostics: (line) => diagnostics.push(line)
    });

    const app = client({ name: 'cli-serve-test-client' });
    const conn = app.connect(
      ndJsonStream(webWritableFromNode(agentIn), webReadableFromNode(agentOut))
    );

    const initialized = await conn.agent.request(methods.agent.initialize, {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'cli-serve-test-client', version: '0.0.0' }
    });
    expect(initialized.agentInfo?.name).toBe('keeco-cli');

    const session = await conn.agent.request(methods.agent.session.new, {
      cwd: '/tmp/keeco-acp-test',
      mcpServers: []
    });
    const prompt = await conn.agent.request(methods.agent.session.prompt, {
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: 'hello-cli-serve' }]
    });
    expect(prompt.stopReason).toBe('end_turn');

    // The admission-authenticated connection carries the SUBJECT principal.
    const connection = await serving.connection;
    expect(connection.principal).toMatchObject({ id: 'user-alice', tenantId: 'tenant-a' });

    // stdout discipline: every byte ever written parses as ndjson protocol.
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    await flush();
    const lines = stdoutChunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
    // No diagnostic ever leaked onto stdout; they went to the sink instead.
    expect(diagnostics).toEqual([]);
    expect(stdoutChunks.join('')).not.toContain('diagnostic');

    // Stream end settles `done` and closes the connection (revoking the
    // admission handle with it).
    agentIn.end();
    await serving.done;
    expect(diagnostics).toContain('acp serve: protocol stream ended');
    expect(await serve.authority.revalidate(grant.handle, connection.connectionId)).toMatchObject({
      ok: false
    });
  });

  it('refuses an un-minted admission handle: no connection, honest diagnostic', async () => {
    const { serve } = makeServe();
    const agentIn = new PassThrough();
    const agentOut = new PassThrough();
    const diagnostics: string[] = [];
    const serving = serveAcpOverStdio({
      serve,
      admissionHandle: 'not-a-real-handle',
      stdin: agentIn,
      stdout: agentOut,
      diagnostics: (line) => diagnostics.push(line)
    });
    await expect(serving.connection).rejects.toMatchObject({
      code: -32000,
      data: { reason: 'unknown-handle' }
    });
    await serving.done;
    expect(diagnostics.some((line) => line.includes('unknown-handle'))).toBe(true);
    // Nothing was ever written to stdout: the refusal never touches the
    // protocol channel.
    const written: Uint8Array[] = [];
    agentOut.on('data', (chunk: Buffer) => written.push(chunk));
    await new Promise((resolve) => setImmediate(resolve));
    expect(written).toHaveLength(0);
  });
});
