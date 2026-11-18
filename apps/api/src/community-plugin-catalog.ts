import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '@keeco/config';
import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import { SafeWebTransport } from '@keeco/websearch';

const catalog = z
  .array(
    z.object({
      id: z.string().min(1).max(256),
      name: z.string().min(1).max(512),
      kind: z.enum(['plugin', 'platform', 'agent', 'skill']),
      protocol: z.string().optional(),
      summary: z.string().max(16000),
      latestVersion: z.string().max(256).nullish(),
      catalogMetadata: z.object({ tags: z.array(z.string().max(256)).max(128).nullish() }).nullish()
    })
  )
  .max(10000);

type DirectoryCategory = 'plugins' | 'agents' | 'skills' | 'mcp';
export function createCommunityDirectory(
  app: FastifyInstance,
  source: AppConfig['pluginCommunity']
) {
  if (!source) return null;
  const transport = new SafeWebTransport({
    exceptions: {
      allow: async ({ origin }) => !!source && origin === new URL(source.origin).origin
    }
  });
  app.addHook('onClose', () => transport.close());
  return {
    async search(
      actor: { tenantId: string; subjectId: string },
      input: { category: DirectoryCategory; locale: 'en' | 'zh-CN'; q?: string }
    ) {
      const { category } = input;
      const hub = category === 'agents' || category === 'skills' ? category : 'capabilities';
      const url = new URL('/api/capabilities', source.origin);
      url.search = new URLSearchParams({
        hub,
        ...(category === 'mcp' ? { kind: 'plugin', protocol: 'mcp' } : {}),
        locale: input.locale,
        sort: 'name'
      }).toString();
      const response = await transport.request({
        tenantId: actor.tenantId,
        url: url.href,
        purpose: 'fetch',
        redirects: false,
        policy: async () => ({ internetBlacklist: [], internalWhitelist: [url.hostname] }),
        signal: AbortSignal.timeout(8000),
        limit: 4 * 1024 * 1024,
        allowTruncation: false
      });
      await response.revalidate();
      if (response.statusCode !== 200) throw new Error('Community catalog unavailable');
      return catalog
        .parse(JSON.parse(response.body.toString('utf8')))
        .filter((item) => {
          switch (category) {
            case 'agents':
              return item.kind === 'agent';
            case 'skills':
              return item.kind === 'skill';
            case 'mcp':
              return item.kind === 'plugin' && item.protocol === 'mcp';
            case 'plugins':
              return item.kind === 'plugin' || item.kind === 'platform';
          }
        })
        .map((item) => {
          const detail = new URL(
            `/hub/${category === 'mcp' ? 'mcps' : category}/detail`,
            source.publicOrigin ?? source.origin
          );
          detail.searchParams.set('id', item.id);
          return {
            id: item.id,
            name: item.name,
            summary: item.summary,
            version: item.latestVersion ?? null,
            tags: item.catalogMetadata?.tags ?? [],
            detailUrl: detail.href
          };
        });
    }
  };
}
/** The operator selects the source. Community identity and local installation authority are independent. */
export function registerCommunityPluginCatalog(
  app: FastifyInstance,
  options: {
    community?: AppConfig['pluginCommunity'];
    resolveActor(request: FastifyRequest): Promise<StandardActor | null> | StandardActor | null;
    service: Pick<StandardPluginService, 'assertAction'>;
  }
) {
  const directory = createCommunityDirectory(app, options.community);
  app.get('/api/v1/plugins/markets/community', async (request, reply) => {
    const actor = await options.resolveActor(request);
    if (!actor) return reply.code(401).send({ error: { code: 'unauthenticated' } });
    try {
      await options.service.assertAction(actor, 'read');
    } catch (cause) {
      if (cause instanceof StandardPluginError && cause.code === 'unauthorized')
        return reply.code(403).send({ error: { code: 'unauthorized' } });
      throw cause;
    }
    const input = z
      .object({
        locale: z.enum(['zh-CN', 'en']).default('zh-CN'),
        category: z.enum(['plugins', 'agents', 'skills', 'mcp']).default('plugins')
      })
      .safeParse(request.query);
    if (!input.success) return reply.code(400).send({ error: { code: 'invalid_request' } });
    if (!directory) return { configured: false, plugins: [] };
    try {
      const plugins = await directory.search(actor, input.data);
      return { configured: true, plugins };
    } catch {
      return reply.code(502).send({ error: { code: 'community_plugin_catalog_unavailable' } });
    }
  });
}
