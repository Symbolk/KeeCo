import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Fastify, { type FastifyInstance } from 'fastify';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import type { PluginComponentBinding, Principal, AuthorizationRequest } from '@keeco/contracts';
import type { AuthorizationPortService, ResourceEvaluator } from '@keeco/identity';
import type { SqliteDatabase } from '@keeco/storage';
import type { LocalPluginAuthority } from './local-plugin-authority.js';

type Owner = { ownerId: string; deviceId: string; tenantId: string; userId: string };
type OwnerPrincipal = Extract<Principal, { kind: 'local-owner' }>;
export interface SharedPluginTool {
  name: string;
  title: string;
  description: string;
  schema: z.ZodObject;
  readOnly: boolean;
  call(owner: OwnerPrincipal, args: Record<string, unknown>): Promise<unknown>;
}
export interface SharedPlugin {
  key: string;
  authority: LocalPluginAuthority;
  tools: SharedPluginTool[];
}
const actor = (owner: Owner) => ({
  tenantId: owner.tenantId,
  subjectId: owner.userId,
  subjectKind: 'user' as const
});
const hash = (secret: string) => createHash('sha256').update(secret).digest();
const deniedMessage = '此连接或插件授权已失效，请在插件设置中重新授权。';
const deny = () =>
  Object.assign(new Error(deniedMessage), {
    statusCode: 403,
    applicationPublicMessage: deniedMessage
  });
const root = '/api/v1/plugin-mcp';
const endpoint = '/mcp/plugins/';
const params = z.object({ id: z.uuid() });
interface Share {
  id: string;
  owner: string;
  device: string;
  installation: string;
  client: string;
  binding: string;
  tools: string;
  digest: string;
  revoked: number;
}

export async function registerPluginMcpSharing(
  app: FastifyInstance,
  options: {
    db: SqliteDatabase;
    current(): Promise<Owner | null>;
    principal(owner: Owner): Promise<OwnerPrincipal>;
    authorization: AuthorizationPortService;
    plugins: SharedPlugin[];
  }
) {
  const { db } = options;
  await db.migrate('external-plugin-mcp', 1, [
    {
      sql: `CREATE TABLE plugin_mcp_clients(
    id TEXT PRIMARY KEY,owner TEXT NOT NULL,device TEXT NOT NULL, installation TEXT NOT NULL, client TEXT NOT NULL,
    binding TEXT NOT NULL, tools TEXT NOT NULL, digest TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0)`
    },
    {
      sql: 'CREATE INDEX plugin_mcp_clients_owner ON plugin_mcp_clients(owner,installation,revoked)'
    }
  ]);
  const row = async (id: string) =>
    (await db.query('SELECT * FROM plugin_mcp_clients WHERE id=? AND revoked=0', [id]))
      .rows[0] as unknown as Share | undefined;
  // Desktop UI ports may change on every boot. Keep a dedicated loopback port for client configs.
  await db.migrate('plugin-mcp-listener', 1, [
    {
      sql: 'CREATE TABLE plugin_mcp_listener (singleton INTEGER PRIMARY KEY CHECK(singleton=1), port INTEGER NOT NULL)'
    }
  ]);
  let listener: FastifyInstance | undefined;
  let origin = '';
  let closed = false;
  let startupError = '';
  const endpointFor = (id: string) => new URL(endpoint + id, origin).href;
  const ensureListener = () =>
    db.coordinate('plugin-mcp-listener', async () => {
      if (closed) throw new Error('host_closed');
      if (listener) return;
      const previous = (await db.query('SELECT port FROM plugin_mcp_listener WHERE singleton=1'))
        .rows[0];
      const server = Fastify({
        logger: false,
        bodyLimit: 512 * 1024,
        forceCloseConnections: true,
        requestTimeout: 15000
      });
      registerEndpoint(server);
      try {
        await server.listen({ host: '127.0.0.1', port: previous ? Number(previous.port) : 0 });
        const address = server.server.address();
        if (!address || typeof address === 'string') throw new Error('listener_unavailable');
        await db.query('INSERT OR IGNORE INTO plugin_mcp_listener(singleton,port) VALUES(1,?)', [
          address.port
        ]);
        origin = 'http://127.0.0.1:' + address.port;
        listener = server;
        startupError = '';
      } catch {
        await server.close();
        startupError = '本机 MCP 端口不可用，请释放端口后重试。';
        throw Object.assign(new Error(startupError), {
          statusCode: 503,
          applicationPublicMessage: startupError
        });
      }
    });
  const ownerFor = async (id: string | undefined) => {
    const owner = await options.current();
    if (!owner || owner.ownerId !== id) throw deny();
    return owner;
  };
  const current = async (grant: Share) => {
    const owner = await ownerFor(grant.owner);
    if (owner.deviceId !== grant.device) throw deny();
    const binding = JSON.parse(grant.binding) as PluginComponentBinding;
    const plugin = options.plugins.find((p) => p.key === binding.packageKey);
    if (!plugin) throw deny();
    await plugin.authority.assert(actor(owner), binding);
    return { owner, plugin, binding };
  };
  const evaluator: ResourceEvaluator = {
    authority: 'device',
    async evaluate(req: AuthorizationRequest) {
      const p = req.principal;
      if (
        p.kind === 'service' &&
        req.resource.id === p.serviceAccountId &&
        p.proof.credentialId === p.serviceAccountId
      ) {
        const grant = await row(p.serviceAccountId);
        if (
          grant &&
          req.action === 'plugin.mcp.invoke' &&
          JSON.parse(grant.tools).includes(req.context?.operation)
        ) {
          const { owner, binding } = await current(grant);
          if (
            isDeepStrictEqual(binding, req.context?.pluginComponent) &&
            owner.userId === p.scope.userId &&
            owner.tenantId === p.scope.tenantId &&
            isDeepStrictEqual(req.resource.scope, p.scope)
          )
            return {
              effect: 'allow',
              decisionId: newEntityId(),
              policyVersion: 'plugin-mcp-client-v1',
              expiresAt: null,
              obligations: [{ kind: 'audit' }]
            };
        }
      }
      return { effect: 'deny', decisionId: newEntityId(), reason: 'plugin_mcp_grant_invalid' };
    }
  };
  const unregister = options.authorization.evaluator('plugin-mcp-client', evaluator);
  app.addHook('onClose', async () => {
    closed = true;
    unregister();
    await db.coordinate('plugin-mcp-listener', async () => {
      await listener?.close();
    });
  });
  app.get(root + '/installations/:id', async (req) => {
    const owner = await ownerFor(req.localActor?.ownerId);
    const id = params.parse(req.params).id;
    const { key } = z.strictObject({ key: z.string().max(214) }).parse(req.query);
    const plugin = options.plugins.find((p) => p.key === key);
    const activeBinding = await plugin?.authority.resolve(actor(owner), id).catch(() => null);
    const grants = (
      await db.query(
        'SELECT id,client,tools,binding FROM plugin_mcp_clients WHERE owner=? AND installation=? AND revoked=0 ORDER BY id',
        [owner.ownerId, id]
      )
    ).rows;
    if (grants.length && !listener) await ensureListener().catch(() => {});
    return {
      listenerError: startupError,
      tools: activeBinding ? plugin!.tools.map((t) => ({ name: t.name, title: t.title })) : [],
      clients: grants.map((g) => ({
        id: g.id,
        client: g.client,
        active: isDeepStrictEqual(activeBinding, JSON.parse(String(g.binding))),
        tools: JSON.parse(String(g.tools)),
        url: listener ? endpointFor(String(g.id)) : null
      }))
    };
  });
  app.post(root + '/installations/:id', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const owner = await ownerFor(req.localActor?.ownerId);
    const input = z
      .strictObject({
        key: z.string().max(214),
        client: z.string().trim().min(1).max(80),
        tools: z.array(z.string().max(128)).min(1).max(64)
      })
      .safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: { message: '请选择客户端和工具。' } });
    const { key, client, tools } = input.data;
    const plugin = options.plugins.find((p) => p.key === key);
    if (!plugin || tools.some((t) => !plugin.tools.some((tool) => tool.name === t))) throw deny();
    const binding = await plugin.authority.resolve(actor(owner), params.parse(req.params).id);
    if (!binding) throw deny();
    await ensureListener();
    const id = newEntityId(),
      token = randomBytes(32).toString('base64url');
    await plugin.authority.withCommit(actor(owner), binding, () =>
      db.query(
        'INSERT INTO plugin_mcp_clients(id,owner,device,installation,client,binding,tools,digest) VALUES(?,?,?,?,?,?,?,?)',
        [
          id,
          owner.ownerId,
          owner.deviceId,
          binding.installationId,
          client,
          JSON.stringify(binding),
          JSON.stringify([...new Set(tools)]),
          hash(token).toString('hex')
        ]
      )
    );
    return { id, url: endpointFor(id), token };
  });
  app.post(root + '/clients/:id/revoke', async (req) => {
    const owner = await ownerFor(req.localActor?.ownerId);
    await db.query('UPDATE plugin_mcp_clients SET revoked=1 WHERE id=? AND owner=?', [
      params.parse(req.params).id,
      owner.ownerId
    ]);
    return { revoked: true };
  });
  function registerEndpoint(serverApp: FastifyInstance) {
    serverApp.route({
      method: ['POST', 'GET', 'DELETE'],
      url: endpoint + ':id',
      bodyLimit: 512 * 1024,
      handler: async (req, reply) => {
        reply.header('cache-control', 'no-store');
        if (
          !origin ||
          req.headers.origin ||
          req.headers.cookie ||
          req.headers.host !== new URL(origin).host
        )
          return reply.code(403).send();
        const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '');
        const parsed = params.safeParse(req.params);
        const grant = match && parsed.success ? await row(parsed.data.id) : null;
        if (!grant || !match || !timingSafeEqual(hash(match[1]!), Buffer.from(grant.digest, 'hex')))
          return reply.code(401).send();
        let checked;
        try {
          checked = await current(grant);
        } catch {
          return reply.code(403).send();
        }
        const { owner, plugin, binding } = checked;
        const tools = plugin.tools.filter((t) =>
          (JSON.parse(grant.tools) as string[]).includes(t.name)
        );
        const handler = createMcpHandler(
          () => {
            const server = new McpServer({ name: 'keeco-plugin', version: '1.0.0' });
            for (const tool of tools)
              server.registerTool(
                tool.name,
                {
                  title: tool.title,
                  description: tool.description,
                  inputSchema: tool.schema,
                  annotations: { readOnlyHint: tool.readOnly }
                },
                async (args, ctx) => {
                  const scope = { tenantId: owner.tenantId, userId: owner.userId };
                  const decision = await options.authorization.authorize({
                    principal: {
                      kind: 'service',
                      serviceAccountId: grant.id,
                      proof: { kind: 'service', credentialId: grant.id },
                      scope
                    },
                    resource: { type: 'plugin-mcp-client', id: grant.id, scope },
                    action: 'plugin.mcp.invoke',
                    context: {
                      operation: tool.name,
                      callId: newEntityId(),
                      pluginComponent: binding
                    }
                  });
                  if (decision.effect !== 'allow') throw deny();
                  const guard = {
                    sql: 'SELECT 1 FROM plugin_mcp_clients WHERE id=? AND owner=? AND revoked=0',
                    params: [grant.id, owner.ownerId],
                    expectRows: 1,
                    beforeCommit: true as const,
                    repeatableRead: true as const
                  };
                  try {
                    const result = await db.withCommitGuard([guard], () =>
                      plugin.authority.withCommit(actor(owner), binding, async () => {
                        ctx.mcpReq.signal.throwIfAborted();
                        const value = await tool.call(await options.principal(owner), args);
                        await db.query('SELECT 1');
                        return value;
                      })
                    );
                    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
                  } catch {
                    return {
                      isError: true,
                      content: [
                        {
                          type: 'text' as const,
                          text: '插件拒绝了调用，请检查工具权限和授权状态。'
                        }
                      ]
                    };
                  }
                }
              );
            return server;
          },
          { maxSubscriptions: 0 }
        );
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers))
          if (
            typeof value === 'string' &&
            !['authorization', 'cookie', 'content-length'].includes(key)
          )
            headers.set(key, value);
        try {
          const response = await handler.fetch(
            new Request(endpointFor(grant.id), {
              method: req.method,
              headers,
              ...(req.method === 'POST' ? { body: JSON.stringify(req.body) } : {})
            })
          );
          reply.code(response.status);
          for (const [key, value] of response.headers) reply.header(key, value);
          return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
        } finally {
          await handler.close();
        }
      }
    });
  }
  if ((await db.query('SELECT id FROM plugin_mcp_clients WHERE revoked=0 LIMIT 1')).rows.length)
    await ensureListener().catch(() => {});
}
