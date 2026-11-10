import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Duplex } from 'node:stream';
import { newEntityId, isEntityId } from '@keeco/ids';
import { LoginDeviceService, LoginDeviceError } from '@keeco/identity';
import type { Pool } from 'pg';
import { readSessionToken } from './session-auth.js';

declare module 'fastify' {
  interface FastifyRequest {
    loginDeviceKey: string | null;
    loginDeviceClaimed: boolean;
    loginDeviceIp: string | null;
  }
}
export function loginDeviceMetadata(request: FastifyRequest) {
  return {
    deviceKey: request.loginDeviceKey ?? undefined,
    ip: request.loginDeviceIp ?? null,
    userAgent: request.headers['user-agent'] ?? null
  };
}
export interface LoginDeviceHooks {
  /**
   * Fired after a successful block of a hardware-keyed device (key_hash
   * non-null — historical placeholders are never paired, so nothing links).
   * Composition revokes the paired node credentials keyed to the device
   * here. Best-effort: the block is already durable, a failure logs and
   * never undoes it — the same contract onPaired applies in reverse.
   */
  readonly onDeviceBlocked?: (input: { accountId: string; deviceKeyHash: string }) => Promise<void>;
}

/** Recognition proof transport shared by PostgreSQL and the local SQLite host.
 * Persistence and device policy remain with each host's identity owner. */
export function registerLoginDeviceTransport(
  app: FastifyInstance,
  cookie: { name: string; secure: boolean; trustedProxyAddresses?: readonly string[] }
): void {
  const deviceCookie = `${cookie.name}_device`;
  app.decorateRequest('loginDeviceKey', null);
  app.decorateRequest('loginDeviceClaimed', false);
  app.decorateRequest('loginDeviceIp', null);
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    const saved = readSessionToken(request.headers.cookie, deviceCookie);
    request.loginDeviceKey =
      saved && /^[A-Za-z0-9_-]{43}$/.test(saved) ? saved : randomBytes(32).toString('base64url');
    const normalize = (ip: string) => ip.replace(/^::ffff:/, '');
    const peer = normalize(request.socket.remoteAddress ?? '');
    const clientIp = normalize(request.ip);
    const proxies = cookie.trustedProxyAddresses ?? ['127.0.0.1', '::1'];
    // A trusted hop without a usable forwarded address is not the client IP.
    request.loginDeviceIp = proxies.includes(peer) && clientIp === peer ? null : clientIp;
  });
  app.addHook('onSend', async (request, reply, payload) => {
    const raw = reply.getHeader('set-cookie');
    const values = raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
    // Keep the recognition cookie across logout; otherwise a blocked device
    // could simply log out and immediately authenticate again.
    if (
      request.loginDeviceKey &&
      reply.statusCode < 400 &&
      (request.loginDeviceClaimed ||
        values.some((v) => v.startsWith(`${cookie.name}=`) && !v.startsWith(`${cookie.name}=;`)))
    ) {
      reply.removeHeader('set-cookie');
      reply.header('set-cookie', [
        ...values,
        `${deviceCookie}=${request.loginDeviceKey}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${cookie.secure ? '; Secure' : ''}`
      ]);
    }
    return payload;
  });
}

/** Device transport is shared by all auth methods and all WebSocket connections. */
export function registerLoginDevices(
  app: FastifyInstance,
  pool: Pool,
  cookie: { name: string; secure: boolean; trustedProxyAddresses?: readonly string[] },
  hooks?: LoginDeviceHooks
) {
  const devices = new LoginDeviceService(pool);
  const sockets = new Map<Duplex, { token: string; id: string }>();
  let stopped = false;
  let sweep: Promise<void> | null = null;
  registerLoginDeviceTransport(app, cookie);
  app.addHook('preHandler', async (request) => {
    if (!request.sessionPrincipal && !request.accountPrincipal) return;
    const token = readSessionToken(request.headers.cookie, cookie.name);
    if (token) {
      // An upgraded socket cannot reliably persist the recognition cookie.
      // Let a normal authenticated HTTP response perform the claim instead.
      if (request.headers.upgrade?.toLowerCase() !== 'websocket')
        request.loginDeviceClaimed = await devices.recognize(token, loginDeviceMetadata(request));
      await devices.touch(token, request.loginDeviceIp);
    }
  });
  app.get('/api/v1/account/devices', async (request) => {
    const token = readSessionToken(request.headers.cookie, cookie.name) ?? '';
    const [data, legacySessions] = await Promise.all([
      devices.list(token),
      devices.legacySessions(token)
    ]);
    return { data, legacySessions };
  });
  app.post('/api/v1/account/devices/revoke-legacy', async (request) => {
    await devices.revokeLegacy(readSessionToken(request.headers.cookie, cookie.name) ?? '');
    await sweep;
    await revalidate();
    return { ok: true };
  });
  app.post('/api/v1/account/devices/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { action?: unknown } | null;
    if (
      !isEntityId(id) ||
      !body ||
      typeof body.action !== 'string' ||
      !['primary', 'block', 'allow'].includes(body.action) ||
      Object.keys(body).some((key) => key !== 'action')
    )
      return reply.code(400).send({ error: '请选择有效的设备操作。', code: 'invalid_request' });
    const token = readSessionToken(request.headers.cookie, cookie.name) ?? '';
    const changed = await devices.change(token, id, body.action as 'primary' | 'block' | 'allow');
    // A blocked device's PAIRED node credentials die with it, in-request:
    // the 200 already means the command path is closed. Only blocks fire,
    // only hardware-keyed rows (placeholders never pair), and a linkage
    // failure logs without undoing the durable block.
    if (body.action === 'block' && changed.deviceKeyHash && hooks?.onDeviceBlocked) {
      await hooks
        .onDeviceBlocked({ accountId: changed.accountId, deviceKeyHash: changed.deviceKeyHash })
        .catch((error: unknown) => {
          app.log.warn(
            `paired-node revocation after blocking device ${id} failed: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
    }
    // A sweep started before the transaction may have observed the old state.
    await sweep;
    await revalidate();
    return { ok: true };
  });
  async function revalidate() {
    if (sweep) return sweep;
    sweep = (async () => {
      for (const [socket, connection] of sockets) {
        if (stopped) break;
        try {
          if (socket.destroyed || !(await devices.lease(connection.token, connection.id)))
            socket.destroy();
        } catch {
          socket.destroy();
        }
      }
    })().finally(() => {
      sweep = null;
    });
    return sweep;
  }
  const timer = setInterval(() => void revalidate(), 10_000);
  timer.unref();
  app.addHook('preClose', async () => {
    stopped = true;
    clearInterval(timer);
    await sweep;
    const ids = [...sockets.values()].map((v) => v.id);
    for (const socket of sockets.keys()) socket.destroy();
    await Promise.all(ids.map((id) => devices.release(id)));
  });
  return {
    devices,
    async track(token: string, socket: Duplex) {
      const id = newEntityId();
      if (stopped || !(await devices.lease(token, id))) {
        socket.destroy();
        return false;
      }
      if (socket.destroyed) {
        await devices.release(id);
        return false;
      }
      sockets.set(socket, { token, id });
      socket.once('close', () => {
        sockets.delete(socket);
        void devices.release(id).catch(() => undefined);
      });
      return true;
    }
  };
}
export function deviceError(error: unknown): error is LoginDeviceError {
  return error instanceof LoginDeviceError;
}
