import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { expect, it } from 'vitest';

it('uses two protocol adapters and two reference composers over the neutral memory boundary while engine imports are forbidden', async () => {
  const requests: { path: string; body: string }[] = [];
  const server = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET') {
      response.end(JSON.stringify({ id: 'fixture', max_tokens: 4096 }));
      return;
    }
    let body = '';
    for await (const chunk of request) body += String(chunk);
    requests.push({ path: request.url!, body });
    response.end(
      JSON.stringify(
        request.url?.endsWith('/messages')
          ? {
              content: [{ type: 'text', text: 'verified' }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 8, output_tokens: 2 }
            }
          : {
              choices: [
                { message: { role: 'assistant', content: 'verified' }, finish_reason: 'stop' }
              ],
              usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 }
            }
      )
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture socket required');
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import assert from 'node:assert/strict';
      import { registerHooks } from 'node:module';
      const hook = registerHooks({ resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        if (/\\/packages\\/(agent-runtime|harness|execution-plane)\\//.test(resolved.url))
          throw new Error('execution_engine_dependency:' + resolved.url);
        return resolved;
      }});
      const protocol = await import('@keeco/agent-protocol');
      const adapters = await import('@keeco/model-adapters');
      const gateway = await import('@keeco/model-gateway');
      const { AgentContextService, agentContextConfigSchema } = await import('@keeco/agent-context');
      const { Context } = await import('@keeco/cordis');
      const { CoreMemory, memoryMaterialDigest, parseResourceMemoryMaterials } = await import('@keeco/memory');
      assert.equal(typeof gateway.createDispatchModelClient, 'function');
      assert.equal(typeof CoreMemory, 'function');
      // This test isolates the replaceable reader boundary. Real engine writes,
      // authority and erasure are exercised by core-memory.pg.test.ts.
      let forgotten = false;
      const text = 'PRIVATE_SOURCE_LITERAL {{unexpanded}}';
      const scope = {kind:'resource',tenantId:'personal-space',userId:'owner',sessionId:null};
      const memory = {readMaterials: async (request) => {
        assert.deepEqual(request, {tenantId:scope.tenantId,userId:scope.userId,sessionId:null});
        if (forgotten) throw new Error('memory_source_unavailable');
        return parseResourceMemoryMaterials({format:'keeco.resource-memory.v1',scope,trust:'reference',materials:[{
          source:{provider:'keeco.memory',resourceType:'personal',id:'source',part:'body',revision:'1',digest:memoryMaterialDigest(text)},
          label:'source',visibility:'private',form:'original',mediaType:'text/plain',text
        }]});
      }};
      const read = async () => JSON.stringify(await memory.readMaterials({tenantId:scope.tenantId,userId:scope.userId,sessionId:null}));
      const facts = { runId: 'caller-owned-run' };
      let completed = 0;
      for (const mode of ['registry', 'replacement']) {
        const replacement = mode === 'replacement' ? {
          assembleReferences: async (request) => protocol.createReferenceAssembly(request, [{id:'memory',version:'1',content:await read()}])
        } : undefined;
        const composer = new AgentContextService(new Context(), agentContextConfigSchema.parse({}), replacement);
        if (!replacement) composer.addContributor({id:'memory',version:'1',contribute:read,validate:async (_facts, content) => assert.equal(content, await read())});
        for (const id of ['openai.chat', 'anthropic.messages']) {
          const assembly = await composer.assemble({...facts,iteration:1,transcript:[{role:'user',content:'CURRENT_USER_CORRECTION'}]});
          const input = {transcript:assembly.transcript,instructions:assembly.instructions,tools:[]};
          const request = {...input,contextPack:protocol.createContextPackManifest(input,{strategyVersion:assembly.strategyVersion,references:assembly.references}),
            beforeDispatch:async () => composer.validateReferences(facts,assembly.references)};
          const client = adapters.createProviderModelClient({protocol:id,baseUrl:${JSON.stringify(`http://127.0.0.1:${address.port}/v1`)},model:'fixture',apiKey:'fixture-only'});
          assert.equal((await client.generate(request)).content,'verified');
          completed++;
          if (completed === 4) {
            forgotten = true;
            await assert.rejects(client.generate(request), /memory_source_unavailable/);
          }
        }
        composer.release();
      }
      hook.deregister();
      console.log(JSON.stringify({completed}));
    `
      ],
      { timeout: 20000, maxBuffer: 1024 * 1024 }
    );
    expect(JSON.parse(stdout.trim())).toEqual({ completed: 4 });
    expect(requests).toHaveLength(4);
    expect(requests.map((r) => r.path)).toEqual([
      '/v1/chat/completions',
      '/v1/messages',
      '/v1/chat/completions',
      '/v1/messages'
    ]);
    for (const request of requests) {
      expect(request.body).toContain('PRIVATE_SOURCE_LITERAL {{unexpanded}}');
      expect(request.body).toContain('CURRENT_USER_CORRECTION');
      expect(request.body).not.toContain('contextPack');
      expect(request.body).not.toContain('beforeDispatch');
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}, 30000);
