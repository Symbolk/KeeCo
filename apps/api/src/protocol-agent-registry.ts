import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { isEntityId, newEntityId } from '@keeco/ids';
import {
  protocolAgentInputSchema,
  type ProtocolAgentInput,
  type ProtocolAgentSummary
} from '@keeco/contracts';
import { AgentCard, approvedCardClient, guardedFetchFor } from '@keeco/protocol-a2a';
import type { SqliteDatabase } from '@keeco/storage/local';

type Configuration =
  | { protocol: 'A2A'; cardUrl: string; card: unknown }
  | { protocol: 'ACP'; executable: string; sha256: string; args: string[] };
export type RegisteredAgent = ProtocolAgentSummary & { config: Configuration };
type Scope = { tenantId: string; ownerId: string };

class RegistrationError extends Error {}

async function resolveCommand(command: string, hostPath: string) {
  const paths = isAbsolute(command)
    ? [command]
    : command.includes('/')
      ? []
      : hostPath
          .split(delimiter)
          .filter(isAbsolute)
          .map((dir) => join(dir, command));
  for (const path of paths) {
    try {
      const executable = await realpath(path);
      await access(executable, constants.X_OK);
      if (!(await stat(executable)).isFile()) continue;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(executable)) hash.update(chunk);
      return { executable, sha256: hash.digest('hex') };
    } catch {
      continue;
    }
  }
  throw new RegistrationError(
    '找不到启动程序。请输入可执行文件的绝对路径，或本机 PATH 中的命令名。'
  );
}

async function readCard(cardUrl: string, fetcher: typeof fetch) {
  const url = new URL(cardUrl);
  if (url.username || url.password || url.hash || !['http:', 'https:'].includes(url.protocol))
    throw new RegistrationError('请输入 HTTP 或 HTTPS Agent Card 地址。');
  try {
    const response = await guardedFetchFor(cardUrl, fetcher)(cardUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new RegistrationError(
        `Agent Card 读取失败（HTTP ${response.status}），请检查地址和访问权限。`
      );
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 256 * 1024) {
        await reader.cancel();
        throw new RegistrationError('Agent Card 超过 256 KB。');
      }
      chunks.push(next.value);
    }
    const json: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const card = AgentCard.fromJSON(json);
    if (
      !card.name.trim() ||
      !card.supportedInterfaces.some(
        (iface) => iface.protocolBinding === 'JSONRPC' && iface.protocolVersion === '1.0'
      )
    )
      throw new RegistrationError('Agent Card 需要包含名称和 A2A 1.0 JSON-RPC 服务地址。');
    await approvedCardClient(json, cardUrl, fetcher);
    return { json, name: card.name.trim().slice(0, 160) };
  } catch (error) {
    if (error instanceof RegistrationError) throw error;
    throw new RegistrationError(
      '无法读取 Agent Card，请检查地址、JSON 格式和同源 JSON-RPC 服务地址。',
      { cause: error }
    );
  }
}

export async function openProtocolAgentRegistry(
  db: SqliteDatabase,
  hostPath: string,
  fetcher: typeof fetch
) {
  await db.migrate('protocol-agent-registrations', 1, [
    {
      sql: `CREATE TABLE protocol_agent_registrations (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL,
      name TEXT NOT NULL, protocol TEXT NOT NULL, source_key TEXT NOT NULL, config TEXT NOT NULL,
      UNIQUE(tenant_id, owner_id, source_key))`
    }
  ]);
  const summary = (row: Record<string, unknown>): ProtocolAgentSummary => ({
    id: String(row.id),
    name: String(row.name),
    protocol: row.protocol as ProtocolAgentSummary['protocol']
  });
  return {
    async list(scope: Scope) {
      return (
        await db.query(
          'SELECT id,name,protocol FROM protocol_agent_registrations WHERE tenant_id=? AND owner_id=? ORDER BY name,id',
          [scope.tenantId, scope.ownerId]
        )
      ).rows.map(summary);
    },
    async get(scope: Scope, id: string): Promise<RegisteredAgent> {
      const row = (
        await db.query(
          'SELECT * FROM protocol_agent_registrations WHERE tenant_id=? AND owner_id=? AND id=?',
          [scope.tenantId, scope.ownerId, id]
        )
      ).rows[0];
      if (!row) throw new Error('external_agent_registration_missing');
      return { ...summary(row), config: JSON.parse(String(row.config)) as Configuration };
    },
    async remove(scope: Scope, id: string) {
      await db.query(
        'DELETE FROM protocol_agent_registrations WHERE tenant_id=? AND owner_id=? AND id=?',
        [scope.tenantId, scope.ownerId, id]
      );
    },
    async add(scope: Scope, input: ProtocolAgentInput): Promise<ProtocolAgentSummary> {
      let config: Configuration;
      let name: string;
      let source: string;
      if (input.protocol === 'A2A') {
        const cardUrl = new URL(input.cardUrl).href;
        const card = await readCard(cardUrl, fetcher);
        config = { protocol: 'A2A', cardUrl, card: card.json };
        name = input.name ?? card.name;
        source = cardUrl;
      } else {
        const command = await resolveCommand(input.command, hostPath);
        config = { protocol: 'ACP', ...command, args: input.args };
        name = input.name ?? basename(input.command).slice(0, 160);
        source = JSON.stringify([command.executable, input.args]);
      }
      const sourceKey = createHash('sha256')
        .update(JSON.stringify([input.protocol, source]))
        .digest('hex');
      return db.coordinate(
        `protocol-agent:${scope.tenantId}:${scope.ownerId}:${sourceKey}`,
        async () => {
          await db.query(
            `INSERT INTO protocol_agent_registrations(id,tenant_id,owner_id,name,protocol,source_key,config)
          VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id,owner_id,source_key) DO NOTHING`,
            [
              newEntityId(),
              scope.tenantId,
              scope.ownerId,
              name,
              input.protocol,
              sourceKey,
              JSON.stringify(config)
            ]
          );
          const result = await db.query(
            'SELECT id,name,protocol FROM protocol_agent_registrations WHERE tenant_id=? AND owner_id=? AND source_key=?',
            [scope.tenantId, scope.ownerId, sourceKey]
          );
          return summary(result.rows[0]!);
        }
      );
    }
  };
}
export type ProtocolAgentRegistry = Awaited<ReturnType<typeof openProtocolAgentRegistry>>;

export function registerProtocolAgentRoutes(app: FastifyInstance, registry: ProtocolAgentRegistry) {
  const path = '/api/v1/protocol-agents';
  app.get(path, async (request, reply) => {
    const actor = request.localActor;
    if (!actor?.ownerId) return reply.code(401).send();
    return reply
      .header('Cache-Control', 'no-store')
      .send(await registry.list({ tenantId: actor.tenantId, ownerId: actor.ownerId }));
  });
  app.post(path, async (request, reply) => {
    const actor = request.localActor;
    if (!actor?.ownerId) return reply.code(401).send();
    if (request.headers.origin !== `${request.protocol}://${request.host}`)
      return reply.code(403).send();
    const input = protocolAgentInputSchema.safeParse(request.body);
    if (!input.success)
      return reply.code(400).send({ error: '请检查名称、地址、命令和参数格式。' });
    try {
      return await registry.add({ tenantId: actor.tenantId, ownerId: actor.ownerId }, input.data);
    } catch (error) {
      if (error instanceof RegistrationError) return reply.code(422).send({ error: error.message });
      throw error;
    }
  });
  app.post(path + '/:id/remove', async (request, reply) => {
    const actor = request.localActor;
    if (!actor?.ownerId) return reply.code(401).send();
    if (request.headers.origin !== `${request.protocol}://${request.host}`)
      return reply.code(403).send();
    const { id } = request.params as { id: string };
    if (!isEntityId(id)) return reply.code(400).send();
    await registry.remove({ tenantId: actor.tenantId, ownerId: actor.ownerId }, id);
    return reply.code(204).send();
  });
}
