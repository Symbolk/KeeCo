import Fastify from 'fastify';
import { afterEach, expect, it } from 'vitest';
import { registerSkillHubRoutes } from '../apps/api/src/skill-hub.js';
import type { SkillHubRouteOptions } from '../apps/api/src/skill-hub.js';

/**
 * An explicit `skillHub.sources: []` composes a client with no remote
 * sources. The sources route must answer 404 hub_source_not_configured, as the
 * composition-root comment promises, not 200 with an empty list. Exercised
 * without a database: only the route's empty-source branch is under test.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function build(sources: { key: string; origin: string }[] | null) {
  const app = Fastify({ logger: false });
  cleanup.push(() => app.close());
  const options: SkillHubRouteOptions = {
    clientFor: () =>
      sources === null
        ? null
        : ({
            listSources: () => sources.map((source) => ({ ...source, publishOrigin: undefined }))
          } as never),
    acquisitionsFor: () => null,
    credentialWriter: null,
    authorize: async () => true,
    resolveActor: () => ({ tenantId: 'local', userId: 'user-1' })
  };
  registerSkillHubRoutes(app, options);
  return app;
}

it('answers 404 when an explicit empty source list composes a source-less client', async () => {
  const app = build([]);
  const response = await app.inject({ url: '/api/v1/skills/hub/sources' });
  expect(response.statusCode).toBe(404);
  expect(response.json().error.code).toBe('hub_source_not_configured');
});

it('answers 404 when the client factory reports the plane unconfigured', async () => {
  const app = build(null);
  const response = await app.inject({ url: '/api/v1/skills/hub/sources' });
  expect(response.statusCode).toBe(404);
  expect(response.json().error.code).toBe('hub_source_not_configured');
});

it('lists a configured source', async () => {
  const app = build([{ key: 'community', origin: 'https://hub.example' }]);
  const response = await app.inject({ url: '/api/v1/skills/hub/sources' });
  expect(response.statusCode).toBe(200);
  expect(response.json().data).toEqual([
    expect.objectContaining({ key: 'community', origin: 'https://hub.example' })
  ]);
});
