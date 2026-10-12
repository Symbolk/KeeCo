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
  }
}
export function loginDeviceMetadata(request: FastifyRequest) {
  return {
    deviceKey: request.loginDeviceKey ?? undefined,
    ip: request.ip ?? null,
    userAgent: request.headers['user-agent'] ?? null
  };
}
/** Device transport is shared by all auth methods and all WebSocket connections. */
export function registerLoginDevices(
  app: FastifyInstance,
  pool: Pool,
  cookie: { name: string; secure: boolean }
) {
  const devices = new LoginDeviceService(pool);
  const deviceCookie = `${cookie.name}_device`;
  const sockets = new Map<Duplex, { token: string; id: string }>();
  let stopped = false;
  let sweep: Promise<void> | null = null;
  app.decorateRequest('loginDeviceKey', null);
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    const saved = readSessionToken(request.headers.cookie, deviceCookie);
    request.loginDeviceKey =
      saved && /^[A-Za-z0-9_-]{43}$/.test(saved) ? saved : randomBytes(32).toString('base64url');
  });
  app.addHook('onSend', async (request, reply, payload) => {
    const raw = reply.getHeader('set-cookie');
    const values = raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
    // Keep the recognition cookie across logout; otherwise a blocked device
    // could simply log out and immediately authenticate again.
    if (
      request.loginDeviceKey &&
      reply.statusCode < 400 &&
      values.some((v) => v.startsWith(`${cookie.name}=`) && !v.startsWith(`${cookie.name}=;`))
    ) {
      reply.removeHeader('set-cookie');
      reply.header('set-cookie', [
        ...values,
        `${deviceCookie}=${request.loginDeviceKey}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${cookie.secure ? '; Secure' : ''}`
      ]);
    }
    return payload;
  });
  app.addHook('preHandler', async (request) => {
    if (!request.sessionPrincipal && !request.accountPrincipal) return;
    const token = readSessionToken(request.headers.cookie, cookie.name);
    if (token) await devices.touch(token, request.ip ?? null);
  });
  app.get('/api/v1/account/devices', async (request) => ({
    data: await devices.list(readSessionToken(request.headers.cookie, cookie.name) ?? '')
  }));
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
    await devices.change(token, id, body.action as 'primary' | 'block' | 'allow');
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
