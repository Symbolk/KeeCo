import { ensureTestLocalOwner } from './helpers/local-owner.js';
import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createModelProviderFetch } from '@keeco/model-gateway';
import { SqliteDatabase } from '@keeco/storage/local';
import { isEntityId, newEntityId } from '@keeco/ids';
import { probePlatformIsolation, type RunRecord, type RunStore } from '@keeco/agent-runtime';
import { openExternalAgentStore } from '@keeco/plugins/external-agents';
import {
  openProtocolAgentRegistry,
  registerProtocolAgentRoutes
} from '../apps/api/src/protocol-agent-registry.js';
import { protocolAgentRunTool } from '../apps/api/src/protocol-agent-execution.js';
// @ts-expect-error The independent official-SDK peer is a plain JavaScript fixture.
import { startIndependentPeer } from './fixtures/protocols/a2a/peer-server.mjs';

let root: string;
let db: SqliteDatabase;
const scope = { tenantId: 'tenant-a', ownerId: 'owner-a' };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-registration-'));
  db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  await ensureTestLocalOwner(db);
});
afterEach(async () => {
  await db.close();
  await rm(root, { recursive: true, force: true });
});

async function runner(
  registry: Awaited<ReturnType<typeof openProtocolAgentRegistry>>,
  id: string,
  fetcher: typeof fetch,
  sessionId = newEntityId()
) {
  const prompt = 'reply to this task';
  const runId = newEntityId();
  const run = {
    id: runId,
    status: 'running',
    leaseGeneration: 1,
    workspaceId: 'workspace',
    tenantId: scope.tenantId,
    barrier: { active: false },
    binding: { closureDigest: 'sealed' },
    input: {
      prompt,
      principal: { subject: { kind: 'user', id: 'alice' } },
      sessionContext: { externalAgent: 'registered:' + id, sessionId }
    }
  } as RunRecord;
  const store = await openExternalAgentStore(db);
  const tool = protocolAgentRunTool({
    registry,
    store,
    workspaceRoot: join(root, 'workspaces'),
    fetch: fetcher,
    runs: {
      getAttempt: async () => ({ status: 'in-flight', runId, callId: 'one', generation: 1 }),
      listCalls: async () => [
        { id: 'one', generation: 1, capabilityId: 'external.registered.run', input: { prompt } }
      ],
      getRun: async () => run,
      revalidateSessionRun: async () => ({ ok: true }),
      readNativeToolDispatch: async () => ({
        capabilityId: 'external.registered.run',
        arguments: { prompt }
      })
    } as unknown as Pick<
      RunStore,
      'getRun' | 'getAttempt' | 'listCalls' | 'revalidateSessionRun' | 'readNativeToolDispatch'
    >,
    authority: { authorize: async () => scope.ownerId }
  });
  return () =>
    tool.run({ prompt }, run, undefined, {
      callId: 'one',
      attemptId: 'attempt'
    });
}

it('imports a Card from an arbitrary path and sends one task to the advertised JSON-RPC interface', async () => {
  const peer = await startIndependentPeer();
  try {
    const cardUrl = peer.url + '/my-agent/card.json';
    const transport = createModelProviderFetch({ allowPrivate: true });
    const fetcher: typeof fetch = async (input, init) =>
      String(input) === cardUrl ? Response.json(peer.cardJson) : transport(input, init);
    const registry = await openProtocolAgentRegistry(db, '', fetcher);
    const input = { protocol: 'A2A' as const, cardUrl };
    const [agent, duplicate] = await Promise.all([
      registry.add(scope, input),
      registry.add(scope, input)
    ]);
    expect(isEntityId(agent.id)).toBe(true);
    expect(duplicate).toEqual(agent);
    const reopened = await openProtocolAgentRegistry(db, '', fetcher);
    expect(await reopened.list(scope)).toEqual([
      { id: agent.id, name: 'Independent Peer Agent', protocol: 'A2A' }
    ]);
    expect(await reopened.list({ ...scope, ownerId: 'bob' })).toEqual([]);
    await expect(reopened.get({ ...scope, tenantId: 'other' }, agent.id)).rejects.toThrow();
    const sessionId = newEntityId();
    const send = await runner(reopened, agent.id, fetcher, sessionId);
    expect(await send()).toEqual({
      state: 'completed',
      output: 'independent peer completed the task'
    });
    expect(await send()).toMatchObject({ state: 'completed' });
    expect(peer.seen.messages).toHaveLength(1);
    await (
      await runner(reopened, agent.id, fetcher, sessionId)
    )();
    await (
      await runner(reopened, agent.id, fetcher)
    )();
    expect(peer.seen.contexts).toHaveLength(3);
    expect(peer.seen.contexts[1]).toBe(peer.seen.contexts[0]);
    expect(peer.seen.contexts[2]).not.toBe(peer.seen.contexts[0]);
    await reopened.remove(scope, agent.id);
    await expect(send()).rejects.toThrow('registration_missing');
  } finally {
    await peer.close();
  }
});

it('refuses unusable cards and missing executables without creating catalog entries', async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json({
      name: 'bad',
      supportedInterfaces: [
        { url: 'https://other.example/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }
      ]
    })
  );
  const registry = await openProtocolAgentRegistry(db, '', fetcher);
  await expect(
    registry.add(scope, { protocol: 'A2A', cardUrl: 'https://agent.example/card' })
  ).rejects.toThrow('同源');
  await expect(
    registry.add(scope, { protocol: 'ACP', command: 'missing-executable', args: [] })
  ).rejects.toThrow('启动程序');
  expect(await registry.list(scope)).toEqual([]);
});

it('accepts same-origin registration and removal only for the authenticated local owner', async () => {
  const host = Fastify();
  const registry = await openProtocolAgentRegistry(db, dirname(process.execPath), fetch);
  let actor: { tenantId: string; ownerId: string; userId: string } | null = null;
  host.decorateRequest('localActor', null);
  host.addHook('onRequest', async (request) => {
    request.localActor = actor;
  });
  registerProtocolAgentRoutes(host, registry);
  const url = '/api/v1/protocol-agents';
  const origin = 'http://localhost:80';
  const headers = { host: 'localhost:80', origin };
  const payload = { protocol: 'ACP', command: process.execPath, args: [] };
  try {
    expect((await host.inject({ url })).statusCode).toBe(401);
    actor = { ...scope, userId: 'alice' };
    expect(
      (
        await host.inject({
          method: 'POST',
          url,
          headers: { ...headers, origin: 'https://other.example' },
          payload
        })
      ).statusCode
    ).toBe(403);
    const added = await host.inject({ method: 'POST', url, headers, payload });
    expect(added.statusCode).toBe(200);
    expect((await host.inject({ url })).json()).toEqual([added.json()]);
    const remove = url + '/' + added.json().id + '/remove';
    actor = { ...scope, ownerId: 'owner-b', userId: 'bob' };
    expect((await host.inject({ url })).json()).toEqual([]);
    await host.inject({ method: 'POST', url: remove, headers });
    actor = { ...scope, userId: 'alice' };
    expect((await host.inject({ url })).json()).toEqual([added.json()]);
    expect((await host.inject({ method: 'POST', url: remove, headers })).statusCode).toBe(204);
    expect((await host.inject({ url })).json()).toEqual([]);
  } finally {
    await host.close();
  }
});

it.skipIf(!probePlatformIsolation().osIsolation)(
  'starts a newly registered ACP program with intact argv and returns its text',
  async () => {
    const fixture = join(root, 'sample agent.mjs');
    await writeFile(
      fixture,
      `import {createInterface} from 'node:readline';
const emit = value => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\\n');
for await (const line of createInterface({input:process.stdin})) {
  const {id,method,params}=JSON.parse(line);
  if(method==='initialize') emit({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
  if(method==='session/new') emit({id,result:{sessionId:'fixture-session'}});
  if(method==='session/load') {globalThis.restored=params.sessionId;emit({id,result:{}});}
  if(method==='session/prompt') {
    emit({method:'session/update',params:{sessionId:params.sessionId,update:{sessionUpdate:'agent_message_chunk',
      content:{type:'text',text:(globalThis.restored || process.argv[2])+' / '+params.prompt[0].text}}}});
    emit({id,result:{stopReason:'end_turn'}});
  }
}`
    );
    const registry = await openProtocolAgentRegistry(db, dirname(process.execPath), fetch);
    const agent = await registry.add(scope, {
      protocol: 'ACP',
      name: 'Fixture ACP',
      command: basename(process.execPath),
      args: [fixture, 'one argument with spaces']
    });
    const sessionId = newEntityId();
    expect(await (await runner(registry, agent.id, fetch, sessionId))()).toEqual({
      state: 'completed',
      output: 'one argument with spaces / reply to this task'
    });
    expect(await (await runner(registry, agent.id, fetch, sessionId))()).toMatchObject({
      output: 'fixture-session / reply to this task'
    });
  }
);
