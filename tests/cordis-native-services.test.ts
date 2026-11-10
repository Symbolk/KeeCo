import { describe, expect, it } from 'vitest';
import { HarnessBootstrap } from '@keeco/execution-plane';
import type { InvocationContext, ModelClient, ModelGenerateRequest } from '@keeco/agent-runtime';
import type { LlmRuntime } from '@keeco/harness/runtime/models';
import { createUserMessage } from '@keeco/harness/runtime/types';
import { fixtureResolver } from './fixtures/dsh-run-path/helpers.js';
import { nativeHostServices, nativeInvocation } from '../apps/api/src/cordis-native-services.js';

describe('installed Cordis governed service authority', () => {
  it('refuses ambient, cross-installation, cross-tenant and changed-model calls; propagates host cancellation and refreshes the client', async () => {
    const seen: ModelGenerateRequest[] = [];
    let client: ModelClient = {
      id: 'first',
      async generate(request) {
        seen.push(request);
        return { content: 'authorized', toolCalls: [] };
      }
    };
    const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'services' });
    bootstrap.useInstallationServices((request) =>
      Promise.resolve(nativeHostServices(request, 'tenant', () => client))
    );
    const generation = await bootstrap.mount({
      role: 'api',
      ownerId: 'services',
      installationId: 'installation',
      publicationId: 'publication',
      entries: [],
      moduleResolver: fixtureResolver(new Map())
    });
    const llm = generation.internalContext().get('llm') as LlmRuntime;
    const consume = async (model = 'model') => {
      const chunks = [];
      for await (const chunk of llm.stream({
        provider: 'keeco',
        model,
        messages: [
          createUserMessage({ content: [{ type: 'text', text: 'test' }], source: { kind: 'user' } })
        ]
      }))
        chunks.push(chunk);
      return chunks;
    };
    const invocation: InvocationContext = {
      runId: 'run',
      callId: 'call',
      attemptId: 'attempt',
      generation: 1,
      bindingDigest: null,
      principal: {
        tenantId: 'tenant',
        workspaceId: 'workspace',
        subjectId: 'user',
        subjectKind: 'user',
        source: 'http-session'
      },
      modelIdentifier: 'model',
      modelCatalogId: null,
      modelSemanticDigest: null,
      agentReleaseId: null,
      tool: null
    };
    const controller = new AbortController();
    const scope = {
      invocation,
      installationId: 'installation',
      publicationId: 'publication',
      signal: controller.signal
    };
    try {
      await expect(consume()).rejects.toThrow();
      expect(
        await nativeInvocation.run({ ...scope, installationId: 'other' }, () => consume())
      ).toContainEqual(
        expect.objectContaining({
          type: 'finish',
          reason: expect.objectContaining({ kind: 'error' })
        })
      );
      expect(
        await nativeInvocation.run(
          {
            ...scope,
            invocation: { ...invocation, principal: { ...invocation.principal, tenantId: 'other' } }
          },
          () => consume()
        )
      ).toContainEqual(
        expect.objectContaining({
          type: 'finish',
          reason: expect.objectContaining({ kind: 'error' })
        })
      );
      expect(await nativeInvocation.run(scope, () => consume('other-model'))).toContainEqual(
        expect.objectContaining({
          type: 'finish',
          reason: expect.objectContaining({ kind: 'error' })
        })
      );
      expect(seen).toHaveLength(0);
      expect(JSON.stringify(await nativeInvocation.run(scope, () => consume()))).toContain(
        'authorized'
      );
      expect(seen[0]!.invocation).toMatchObject({
        runId: 'run',
        principal: { tenantId: 'tenant' },
        modelIdentifier: 'model'
      });
      client = {
        id: 'second',
        async generate(request) {
          seen.push(request);
          return { content: 'refreshed', toolCalls: [] };
        }
      };
      expect(JSON.stringify(await nativeInvocation.run(scope, () => consume()))).toContain(
        'refreshed'
      );
      controller.abort();
      expect(seen.every((request) => request.signal?.aborted)).toBe(true);
      await expect(nativeInvocation.run(scope, () => consume())).rejects.toThrow();
      expect(seen).toHaveLength(2);
    } finally {
      await bootstrap.close();
    }
  });
});
