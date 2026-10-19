import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isEntityId, isAccountReferenceIncludingLegacy } from '@keeco/ids';
import {
  newSessionToken,
  type AccountConnection,
  type OutboundCredentialPort,
  type SqliteAccountConnections
} from '@keeco/identity';
import { pairingConsumedSchema } from '@keeco/contracts';

const entity = z.string().refine(isEntityId);
// Existing references arrive from the authenticated remote authority. Do not
// rewrite historical account/tenant keys merely to connect a new UUID v7 device.
const accountReference = z.string().refine(isAccountReferenceIncludingLegacy);
const tenantReference = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);
const previewSchema = z.object({
  accountId: accountReference,
  displayName: z.string(),
  tenantId: tenantReference,
  expiresAt: z.string().datetime()
});
const identitySchema = z.object({
  accountId: accountReference,
  deviceId: entity,
  enterprises: z.array(z.object({ id: tenantReference, name: z.string() }))
});
const inputSchema = z
  .object({
    authorizationCode: z.string().min(1).max(4096),
    confirmAccountId: accountReference.optional()
  })
  .strict();

export function parseDeviceAuthorization(value: string) {
  if (!value.startsWith('keeco-connect:')) throw new Error('请粘贴 Web 页面生成的完整授权码。');
  const parsed = z
    .object({
      version: z.literal(1),
      origin: z.string().max(2048),
      code: z.string().min(1).max(512)
    })
    .strict()
    .parse(
      JSON.parse(Buffer.from(value.slice('keeco-connect:'.length), 'base64url').toString('utf8'))
    );
  return { ...parsed, origin: authorizationOrigin(parsed.origin) };
}

function authorizationOrigin(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new Error('授权地址必须是安全的 HTTPS 服务。');
  return url.origin;
}

export function registerLocalAccountConnection(
  app: FastifyInstance,
  deps: {
    links: SqliteAccountConnections;
    credentials: OutboundCredentialPort;
    actor(request: FastifyRequest): { accountId?: string } | null;
    coordinate<T>(work: () => Promise<T>): Promise<T>;
    fetchImpl?: typeof fetch;
  }
) {
  const remote = (origin: string, path: string, body?: unknown, key?: string) =>
    (deps.fetchImpl ?? fetch)(`${origin}${path}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: `Bearer ${key}` } : {})
      },
      body: JSON.stringify(body ?? {})
    });
  const revoke = async (connection: AccountConnection, proof: { key: string; code?: string }) => {
    const response = await remote(
      connection.baseUrl,
      '/api/v1/device-access/revoke',
      proof.code ? { code: proof.code } : undefined,
      proof.key
    );
    if (!response.ok && response.status !== 401) throw new Error('云端暂未确认撤销。');
    await deps.links.finish(connection);
  };
  const preview = async (code: ReturnType<typeof parseDeviceAuthorization>) => {
    const response = await remote(code.origin, '/api/v1/device-access/preview', {
      code: code.code
    });
    if (!response.ok) throw new Error('授权码已失效，或该 Web 服务尚未支持设备接入。');
    const facts = previewSchema.parse(await response.json());
    if (Date.parse(facts.expiresAt) <= Date.now()) throw new Error('授权码已过期。');
    return facts;
  };
  app.get('/api/v1/account/connection', async (request, reply) => {
    const accountId = deps.actor(request)?.accountId;
    if (!accountId) return reply.code(401).send();
    const connections = await Promise.all(
      (await deps.links.list(accountId)).map(async (connection) => {
        const view = {
          id: connection.id,
          accountId: connection.accountId,
          deviceId: connection.deviceId,
          baseUrl: connection.baseUrl,
          state: connection.state
        };
        if (connection.state !== 'connected') return { ...view, availability: 'stopped' };
        try {
          const credential = await deps.credentials.outboundCredentialOf(connection.targetScope);
          if (credential?.kind !== 'ok') return { ...view, availability: 'unavailable' };
          const response = await remote(
            connection.baseUrl,
            '/api/v1/device-access/identity',
            undefined,
            credential.deviceKey
          );
          if (response.status === 401) {
            await deps.links.finish(connection);
            return { ...view, state: 'revoked', availability: 'stopped' };
          }
          if (!response.ok) return { ...view, availability: 'unavailable' };
          const identity = identitySchema.parse(await response.json());
          if (
            identity.accountId !== connection.accountId ||
            identity.deviceId !== connection.deviceId
          )
            return { ...view, availability: 'unavailable' };
          return { ...view, availability: 'available', enterprises: identity.enterprises };
        } catch {
          return { ...view, availability: 'unavailable' };
        }
      })
    );
    return { mode: 'local', connections };
  });
  const completeConnection = async (
    localAccountId: string,
    code: ReturnType<typeof parseDeviceAuthorization>,
    action: 'preview' | 'connect',
    confirmAccountId?: string
  ) => {
    const facts = await preview(code);
    const links = await deps.links.list(localAccountId);
    if (links.some((link) => link.accountId !== facts.accountId))
      throw new Error('本地主体已关联其他统一账号，请先单独处理数据归属。');
    const previous = links.find((c) => c.baseUrl === code.origin);
    if (previous && (previous.accountId !== facts.accountId || previous.state !== 'revoked'))
      throw new Error('请先撤销原连接；更换账号需要单独处理本地数据归属。');
    if (action === 'preview') return { ...facts, baseUrl: code.origin };
    if (confirmAccountId !== facts.accountId && confirmAccountId !== 'web-approved')
      throw new Error('请确认经 Web 核验的账号后再连接。');
    await deps.links.ready();
    const targetScope = `cloud:${facts.tenantId}`;
    if (await deps.credentials.outboundCredentialOf(targetScope))
      throw new Error('此目标已有设备凭据，请先处理原连接。');
    const key = newSessionToken();
    const proof = { key, code: code.code };
    let connection = await deps.links.begin({
      localAccountId,
      accountId: facts.accountId,
      deviceId: null,
      targetScope,
      baseUrl: code.origin
    });
    // The cancellation proof is durable BEFORE consume. A lost response cannot orphan access.
    await deps.links.suspend(connection, JSON.stringify(proof));
    try {
      const response = await remote(code.origin, '/api/v1/connectors/devices/pairing/consume', {
        code: code.code,
        deviceKey: key,
        metadata: { ip: null, userAgent: 'KeeCo Desktop' }
      });
      if (!response.ok) throw new Error('Web 授权未完成。');
      const consumed = pairingConsumedSchema.parse(await response.json());
      if (consumed.accountId !== facts.accountId || consumed.tenantId !== facts.tenantId)
        throw new Error('授权账号发生变化。');
      connection = await deps.links.recordDevice(connection, consumed.deviceId);
      await deps.credentials.recordOutboundCredential({
        targetScope,
        deviceKey: key,
        generation: consumed.generation,
        expiresAt: consumed.expiresAt,
        baseUrl: code.origin,
        targetTenantId: consumed.tenantId
      });
      await deps.links.activate(connection);
    } catch {
      try {
        await revoke(connection, proof);
      } catch {
        /* Sealed cancellation remains available after restart. */
      }
      throw new Error('本机未能完成连接，授权已停止；请查看连接状态并重试撤销。');
    }
    return { connected: true, accountId: facts.accountId };
  };
  // Pending handoffs contain only a short-lived secret. A host restart abandons
  // them safely; no device is created until the existing durable consume flow.
  const pending = new Map<
    string,
    {
      origin: string;
      secret: string;
      userCode: string;
      expiresAt: string;
      verificationUrl: string;
      connected?: boolean;
    }
  >();
  for (const action of ['start', 'status', 'cancel'] as const) {
    app.post(`/api/v1/account/connection/authorization/${action}`, async (request, reply) => {
      const accountId = deps.actor(request)?.accountId;
      if (!accountId) return reply.code(401).send();
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send();
      reply.header('Cache-Control', 'no-store');
      try {
        return await deps.coordinate(async () => {
          let current = pending.get(accountId);
          if (action === 'start') {
            const input = z.strictObject({ origin: z.string().max(2048) }).parse(request.body);
            const origin = authorizationOrigin(input.origin);
            if (
              (await deps.links.list(accountId)).some(
                (link) => link.baseUrl === origin && link.state !== 'revoked'
              )
            )
              throw Error('此服务已连接，请先查看现有连接。');
            if (current && !current.connected) {
              const canceled = await remote(
                current.origin,
                '/api/v1/device-access/authorization/cancel',
                { secret: current.secret }
              );
              if (!canceled.ok && canceled.status !== 404) throw Error('请先重试取消上一次授权。');
            }
            const response = await remote(origin, '/api/v1/device-access/authorization/start', {
              deviceName: 'KeeCo 桌面应用'
            });
            if (!response.ok) throw Error('暂时无法发起授权，请确认企业提供的 KeeCo Web 地址。');
            const result = z
              .object({
                userCode: z.string().regex(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/),
                secret: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
                expiresAt: z.string().datetime()
              })
              .parse(await response.json());
            current = { ...result, origin, verificationUrl: `${origin}/device/authorize` };
            pending.set(accountId, current);
            return {
              userCode: current.userCode,
              expiresAt: current.expiresAt,
              verificationUrl: current.verificationUrl,
              state: 'pending'
            };
          }
          if (!current) return { state: 'idle' };
          if (current.connected) return { state: 'connected' };
          if (action === 'cancel') {
            const response = await remote(
              current.origin,
              '/api/v1/device-access/authorization/cancel',
              { secret: current.secret }
            );
            if (!response.ok && response.status !== 404) throw Error('取消尚未确认，请重试。');
            pending.delete(accountId);
            return { state: 'canceled' };
          }
          const response = await remote(
            current.origin,
            '/api/v1/device-access/authorization/status',
            { secret: current.secret }
          );
          if (!response.ok) throw Error('暂时无法核验授权状态，请稍后重试。');
          const result = z
            .object({ state: z.enum(['pending', 'approved', 'expired', 'canceled']) })
            .parse(await response.json());
          if (result.state !== 'approved') return result;
          const code = { version: 1 as const, origin: current.origin, code: current.secret };
          await completeConnection(accountId, code, 'connect', 'web-approved');
          current.connected = true;
          current.secret = '';
          return { state: 'connected' };
        });
      } catch (error) {
        return reply.code(409).send({
          error: {
            code: 'device_authorization_not_completed',
            message:
              error instanceof z.ZodError
                ? '授权响应无效，请重新发起。'
                : error instanceof Error
                  ? error.message
                  : '授权未完成。'
          }
        });
      }
    });
  }
  for (const action of ['preview', 'connect'] as const) {
    app.post(`/api/v1/account/connection/${action}`, async (request, reply) => {
      const localAccountId = deps.actor(request)?.accountId;
      if (!localAccountId) return reply.code(401).send();
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send();
      const parsed = inputSchema.safeParse(request.body);
      if (!parsed.success)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_authorization', message: '授权码格式无效。' } });
      try {
        return await deps.coordinate(async () => {
          const code = parseDeviceAuthorization(parsed.data.authorizationCode.trim());
          return completeConnection(localAccountId, code, action, parsed.data.confirmAccountId);
        });
      } catch (error) {
        return reply.code(409).send({
          error: {
            code: 'connection_not_completed',
            message:
              error instanceof z.ZodError
                ? '授权响应格式无效。'
                : error instanceof Error
                  ? error.message
                  : '连接未完成。'
          }
        });
      }
    });
  }
  app.post('/api/v1/account/connection/:id/revoke', async (request, reply) => {
    const accountId = deps.actor(request)?.accountId;
    if (!accountId) return reply.code(401).send();
    if (request.headers.origin !== `${request.protocol}://${request.host}`)
      return reply.code(403).send();
    return deps.coordinate(async () => {
      const connection = (await deps.links.list(accountId)).find(
        (c) => c.id === (request.params as { id: string }).id
      );
      if (!connection) return reply.code(404).send();
      if (connection.state === 'revoked') return { state: 'revoked' };
      const pending = await deps.links.revocationKey(connection);
      // No remote consume can start before the cancellation proof is persisted.
      // A keyring failure in that window must not leave an unrecoverable local link.
      if (!pending && connection.state === 'connecting' && connection.deviceId === null) {
        await deps.links.finish(connection);
        return { state: 'revoked' };
      }
      let proof: { key: string; code?: string } | null = pending ? JSON.parse(pending) : null;
      if (!proof) {
        const credential = await deps.credentials.outboundCredentialOf(connection.targetScope);
        if (credential?.kind === 'ok') proof = { key: credential.deviceKey };
      }
      if (!proof)
        return reply.code(409).send({
          error: {
            code: 'revocation_proof_unavailable',
            message: '设备凭据不可用，请在 Web 的登录设备页面撤销此设备。'
          }
        });
      await deps.links.suspend(connection, JSON.stringify(proof));
      try {
        await revoke(connection, proof);
        return { state: 'revoked' };
      } catch {
        return reply.code(202).send({ state: 'revocation_pending' });
      }
    });
  });
}
