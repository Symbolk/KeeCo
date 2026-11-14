import { createServer } from 'node:http';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { client, methods, ndJsonStream } from '@agentclientprotocol/sdk';
import { configSchema } from '@keeco/config';
import { executionPrincipalFromTransport } from '@keeco/protocol-acp';
import { webReadableFromNode, webWritableFromNode } from '@keeco/protocol-acp';
import { acpCommand } from '../apps/cli/src/acp-command.js';
import {
  createAcpCliRuntime,
  createIsolationHostFromConfig,
  isolationProfileFromConfig
} from '../apps/cli/src/acp-runtime.js';
import { serveAcpOverStdio } from '../apps/cli/src/acp.js';

/**
 * ACP CLI production bootstrap (P25c / P07-L functional round): validated
 * YAML → Agent role over pipes, host-minted admission, `acp-stdio`
 * provenance. Isolation host construction is covered by the existing
 * Seatbelt suite; these tests stay off that adapter so they run everywhere.
 */

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('ACP CLI YAML contract', () => {
  it('defaults acp to null so existing profiles stay valid', () => {
    expect(configSchema.parse({}).acp).toBeNull();
  });

  it('accepts an operator-declared serve subject without isolation', () => {
    const config = configSchema.parse({
      acp: { serve: { subject: { kind: 'user', id: 'operator' } } }
    });
    expect(config.acp?.serve?.subject).toEqual({ kind: 'user', id: 'operator' });
    expect(config.acp?.serve?.agentInfo.name).toBe('keeco');
    expect(config.acp?.isolation).toBeNull();
  });

  it('rejects memoryBytes, open network, relative workspace roots and extra credential keys', () => {
    expect(
      configSchema.safeParse({
        acp: {
          isolation: { workspaceRoot: '/tmp/keeco-acp', limits: { memoryBytes: 1024 } }
        }
      }).success
    ).toBe(false);
    expect(
      configSchema.safeParse({
        acp: { isolation: { workspaceRoot: '/tmp/keeco-acp', network: 'open' } }
      }).success
    ).toBe(false);
    expect(
      configSchema.safeParse({
        acp: { isolation: { workspaceRoot: 'relative/workspace' } }
      }).success
    ).toBe(false);
    expect(
      configSchema.safeParse({
        acp: {
          isolation: {
            workspaceRoot: '/tmp/keeco-acp',
            credentialRefs: ['MODEL_API_KEY'],
            credentials: { OTHER_TOKEN: 'x' }
          }
        }
      }).success
    ).toBe(false);
    expect(
      configSchema.safeParse({
        acp: {
          isolation: {
            workspaceRoot: '/tmp/keeco-acp',
            credentialRefs: ['MODEL_API_KEY'],
            credentials: { MODEL_API_KEY: 'from-local-yaml' }
          }
        }
      }).success
    ).toBe(true);
  });

  it('builds a stdio profile without memoryBytes', () => {
    const config = configSchema.parse({
      acp: {
        isolation: {
          workspaceRoot: '/tmp/keeco-acp',
          limits: { cpuSeconds: 5, wallClockMs: 1000, maxProcesses: 1 }
        }
      }
    });
    const profile = isolationProfileFromConfig(config.acp!.isolation!);
    expect(profile.network).toBe('none');
    expect(profile.limits).toEqual({ cpuSeconds: 5, wallClockMs: 1000, maxProcesses: 1 });
    expect(profile).not.toHaveProperty('memoryBytes');
  });
});

describe('ACP CLI runtime serve', () => {
  it('refuses to assemble without acp.serve (a process is not a principal)', async () => {
    await expect(createAcpCliRuntime(configSchema.parse({}))).rejects.toThrow(/acp\.serve/);
  });

  it('refuses untrusted connect without OS isolation (a same-user subprocess is not a boundary)', async () => {
    expect(() => createIsolationHostFromConfig(configSchema.parse({}))).toThrow(/acp\.isolation/);
    await expect(
      acpCommand(['connect', '--peer', 'external-agent'], configSchema.parse({}))
    ).rejects.toThrow(/acp\.serve\.subject/);
    await expect(
      acpCommand(
        ['connect', '--peer', 'external-agent'],
        configSchema.parse({
          acp: {
            serve: { subject: { kind: 'user', id: 'operator' } },
            peers: [
              {
                peerId: 'external-agent',
                name: 'external',
                command: '/usr/bin/true',
                trust: 'untrusted'
              }
            ]
          }
        })
      )
    ).rejects.toThrow(/acp\.isolation/);
  });

  it('preserves ACP stdio provenance and refuses the retired YAML-only model fallback', async () => {
    let providerCalls = 0;
    const wire = createServer(async (request, response) => {
      providerCalls++;
      for await (const chunk of request) void chunk;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'ACP fixture reply' },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
        })
      );
    });
    await new Promise<void>((done) => wire.listen(0, '127.0.0.1', done));
    cleanup.push(() => new Promise<void>((done) => wire.close(() => done())));
    const address = wire.address();
    if (!address || typeof address === 'string') throw new Error('Missing ACP test listener');
    const config = configSchema.parse({
      models: {
        default: {
          protocol: 'openai.chat',
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: 'acp-wire',
          apiKey: 'isolated'
        }
      },
      logging: { level: 'silent' },
      acp: { serve: { subject: { kind: 'user', id: 'operator' } } }
    });
    const runtime = await createAcpCliRuntime(config);
    cleanup.push(() => runtime.close());
    const grant = runtime.serve.admit({
      kind: 'user',
      id: 'operator',
      tenantId: config.runtime.tenantId,
      workspaceId: config.runtime.workspaceId
    });
    const agentIn = new PassThrough();
    const agentOut = new PassThrough();
    const serving = serveAcpOverStdio({
      serve: runtime.serve,
      admissionHandle: grant.handle,
      stdin: agentIn,
      stdout: agentOut,
      diagnostics: () => undefined
    });
    const app = client({ name: 'cli-runtime-test' });
    const conn = app.connect(
      ndJsonStream(webWritableFromNode(agentIn), webReadableFromNode(agentOut))
    );
    const initialized = await conn.agent.request(methods.agent.initialize, {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'cli-runtime-test', version: '0.0.0' }
    });
    expect(initialized.agentInfo?.name).toBe('keeco');
    const session = await conn.agent.request(methods.agent.session.new, {
      cwd: '/tmp/keeco-acp-test',
      mcpServers: []
    });
    const prompt = await conn.agent.request(methods.agent.session.prompt, {
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: 'hello-cli-runtime' }]
    });
    const runs = await runtime.stores.runStore.listRuns(
      { tenantId: config.runtime.tenantId, workspaceId: config.runtime.workspaceId },
      { limit: 8 }
    );
    expect(prompt.stopReason).toBe('refusal');
    expect(runs[0]).toMatchObject({ status: 'failed', failure: { code: 'model_unavailable' } });
    expect(providerCalls).toBe(0);
    expect(runs[0]?.input.principal?.source).toBe('acp-stdio');
    expect(runs[0]?.input.principal?.subject).toEqual({ kind: 'user', id: 'operator' });
    agentIn.end();
    await serving.done;
  });
});

describe('ACP stdio provenance', () => {
  it('maps a transport principal to acp-stdio, never a session or machine grant', () => {
    const principal = executionPrincipalFromTransport({
      kind: 'user',
      id: 'operator',
      tenantId: 'local',
      workspaceId: 'default'
    });
    expect(principal.source).toBe('acp-stdio');
    expect(principal.machine).toBeUndefined();
    expect(principal.delegatedBy).toBeNull();
  });
});
