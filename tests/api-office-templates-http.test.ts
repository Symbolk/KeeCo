import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { OfficeServiceError, type OfficeInvocationPort } from '@keeco/plugins/builtin/office';
import { registerOfficeTemplateRoutes } from '../apps/api/src/office-template-routes.js';
import type { SessionPrincipal } from '../apps/api/src/session-auth.js';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const PRINCIPAL = {
  user: { tenantId: 'tenant-1', id: 'user-1' }
} as unknown as SessionPrincipal;

async function appFor(office: () => OfficeInvocationPort | undefined): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorateRequest('sessionPrincipal', null);
  app.addHook('onRequest', async (request) => {
    if (request.headers['x-test-principal'] === 'yes') request.sessionPrincipal = PRINCIPAL;
  });
  registerOfficeTemplateRoutes(app, { office });
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

const AUTHED = { 'x-test-principal': 'yes' } as const;

describe('office template HTTP', () => {
  it('says the plugin is off and does not send an empty catalog', async () => {
    const app = await appFor(() => undefined);
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/office/templates',
      headers: AUTHED
    });
    expect(response.statusCode).toBe(503);
    const body = response.json() as { code: string; message: string; templates?: unknown };
    expect(body).toEqual({ code: 'unavailable', message: 'Office 插件未启用' });
    expect(body.templates).toBeUndefined();
    const themes = await app.inject({
      method: 'GET',
      url: '/api/v1/office/themes',
      headers: AUTHED
    });
    expect(themes.json()).toEqual({ code: 'unavailable', message: 'Office 插件未启用' });
  });

  it('lists templates and one template when the plugin is on', async () => {
    const app = await appFor(
      () =>
        ({
          invokeWithContext: async (_context, operation) =>
            operation === 'listthemes'
              ? { templates: [{ templateId: 'theme-1', kind: 'theme' }] }
              : { templates: [{ templateId: 'tpl-1', name: '周报' }] }
        }) as OfficeInvocationPort
    );
    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/office/templates',
      headers: AUTHED
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual({ templates: [{ templateId: 'tpl-1', name: '周报' }] });
    const one = await app.inject({
      method: 'GET',
      url: '/api/v1/office/templates/tpl-1',
      headers: AUTHED
    });
    expect(one.json()).toEqual({ template: { templateId: 'tpl-1', name: '周报' } });
    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/office/templates/missing',
      headers: AUTHED
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).not.toHaveProperty('templates');
  });

  it('passes the plugin message through when the catalog is not mounted', async () => {
    const app = await appFor(
      () =>
        ({
          invokeWithContext: async () => {
            throw new OfficeServiceError('unavailable', 'Office 插件未启用');
          }
        }) as OfficeInvocationPort
    );
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/office/templates',
      headers: AUTHED
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ code: 'unavailable', message: 'Office 插件未启用' });
  });
});
