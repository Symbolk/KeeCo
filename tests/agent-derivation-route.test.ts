import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { AgentAuthoringService, InMemoryAgentPlatformStore } from '@keeco/agent-platform';
import { registerAgentPlatformRoutes } from '../apps/api/src/agent-platform.js';
import { seedDerivation } from './helpers/agent-derivation-source.js';

it('never drops an explicit upstream reference at the original authoring HTTP boundary', async () => {
  const store = new InMemoryAgentPlatformStore(),
    h = await seedDerivation(store);
  const app = Fastify();
  registerAgentPlatformRoutes(app, {
    service: new AgentAuthoringService(store),
    resolveActor: () => h.actor,
    creationPrincipalOf: () => h.principal
  });
  try {
    const before = await store.listAgents(h.scope.tenantId);
    const response = await app.inject({ method: 'POST', url: '/api/v1/agents', payload: h.input });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('agent_derivation_forbidden');
    expect(await store.listAgents(h.scope.tenantId)).toEqual(before);
    const malformed = await app.inject({
      method: 'POST',
      url: '/api/v1/agents',
      payload: { ...h.input, sourceCandidate: null }
    });
    expect(malformed.statusCode).toBe(409);
  } finally {
    await app.close();
  }
});

it('uses the host actor and resource authorization for the referenced candidate', async () => {
  const store = new InMemoryAgentPlatformStore(),
    h = await seedDerivation(store);
  const app = Fastify();
  registerAgentPlatformRoutes(app, {
    service: h.author,
    resolveActor: () => h.actor,
    creationPrincipalOf: () => h.principal
  });
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/agents',
      payload: {
        ...h.input,
        actor: h.scope.userId,
        principal: { kind: 'account', accountId: h.scope.userId }
      }
    });
    expect(response.statusCode).toBe(201);
    const id = response.json().id as string;
    expect(
      (await store.getDraft(h.scope.tenantId, id))?.sourceEvidence?.derivations?.[0]?.candidateId
    ).toBe(h.candidate.id);
    expect((await store.getCreationEvidence(h.scope.tenantId, id))?.creator.id).toBe(
      h.actor.userId
    );
  } finally {
    await app.close();
  }
});
