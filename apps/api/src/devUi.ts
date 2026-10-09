import { request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import type { ClientRequest } from 'node:http';
import type { Duplex } from 'node:stream';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { FastifyInstance } from 'fastify';
import { isServicePath } from './ui.js';

/** Hop-by-hop and length headers never travel through the proxy verbatim. */
const DROPPED_HEADERS = new Set([
  'connection',
  'content-length',
  'keep-alive',
  'host',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
]);

function forwardHeaders(source: IncomingHttpHeaders): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (DROPPED_HEADERS.has(key.toLowerCase())) continue;
    if (value === undefined) continue;
    headers[key] = Array.isArray(value) ? value.join(', ') : value;
  }
  return headers;
}

/**
 * Single-port development mode: the gateway keeps serving every service path
 * (API, health, SSE) itself and forwards everything else — pages, modules,
 * HMR and client WebSocket upgrades — to the configured Vite dev server.
 * Production keeps serving the built client bundle from disk instead.
 */
export function registerDevUiProxy(app: FastifyInstance, upstream: URL): void {
  app.route({
    method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    url: '/*',
    handler: async (request, reply) => {
      if (isServicePath(request.url)) {
        return reply.code(404).send({
          error: { code: 'NOT_FOUND', message: 'Route not found', requestId: request.id }
        });
      }
      let body: string | undefined;
      if (request.body !== undefined && request.method !== 'GET' && request.method !== 'HEAD') {
        // The content-type parser already consumed the stream: JSON bodies
        // arrive parsed and are re-serialized; unknown types arrive as buffers.
        body = Buffer.isBuffer(request.body)
          ? request.body.toString('utf8')
          : typeof request.body === 'string'
            ? request.body
            : JSON.stringify(request.body);
      }
      let upstreamResponse: Response;
      try {
        upstreamResponse = await fetch(
          new URL(request.url, upstream),
          body === undefined
            ? { method: request.method, headers: forwardHeaders(request.headers) }
            : { method: request.method, headers: forwardHeaders(request.headers), body }
        );
      } catch {
        return reply.code(502).send({
          error: {
            code: 'DEV_UI_UPSTREAM_UNAVAILABLE',
            message: 'Development UI upstream is not responding',
            requestId: request.id
          }
        });
      }
      reply.hijack();
      const headers: Record<string, string | string[]> = {};
      for (const [key, value] of upstreamResponse.headers) {
        if (DROPPED_HEADERS.has(key) || key === 'content-encoding') continue;
        headers[key] = value;
      }
      const setCookie = upstreamResponse.headers.getSetCookie();
      if (setCookie.length > 0) headers['set-cookie'] = setCookie;
      reply.raw.writeHead(upstreamResponse.status, headers);
      if (upstreamResponse.body === null) {
        reply.raw.end();
        return;
      }
      const stream = Readable.fromWeb(upstreamResponse.body as NodeWebReadableStream);
      try {
        // A Vite restart or a cancelled browser request must close both ends
        // without emitting an unhandled stream error on the API process.
        await pipeline(stream, reply.raw);
      } catch {
        // Headers may already be sent; pipeline destroys the interrupted
        // response, so there is no second HTTP response to send here.
        request.log.debug('Development UI response stream interrupted');
      }
    }
  });
}

/**
 * Raw upgrade bridge to the Vite dev server, installed by the gateway's
 * single upgrade arbiter for every non-service path (Vite HMR and client
 * sockets). The arbiter — not this module — decides which upgrades reach the
 * bridge, so a bridged handshake can never race the websocket router for the
 * same socket.
 */
export interface DevUiUpgradeBridge {
  handle(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  /** Destroy and confirm every pending handshake and upgraded socket closed. */
  close(): Promise<void>;
}

export function createUpgradeBridge(upstream: URL): DevUiUpgradeBridge {
  const clients = new Set<Duplex>();
  const peers = new Set<Duplex>();
  const requests = new Set<ClientRequest>();
  let closed = false;
  const waitClosed = (resource: Duplex | ClientRequest): Promise<void> => {
    if (resource.destroyed) return Promise.resolve();
    return new Promise((resolve) => resource.once('close', resolve));
  };
  const handle = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (closed) {
      socket.destroy();
      return;
    }
    clients.add(socket);
    socket.once('close', () => clients.delete(socket));
    const target = new URL(request.url ?? '/', upstream);
    const headers = forwardHeaders(request.headers);
    // The hop-by-hop filter strips these for ordinary request forwarding
    // (fetch forbids them), but the upgrade handshake needs them intact.
    headers.connection = 'Upgrade';
    headers.upgrade = request.headers.upgrade ?? 'websocket';
    const proxyRequest = httpRequest({
      hostname: target.hostname,
      port: target.port || 80,
      path: `${target.pathname}${target.search}`,
      headers
    });
    requests.add(proxyRequest);
    proxyRequest.once('close', () => requests.delete(proxyRequest));
    proxyRequest.on('upgrade', (response, proxySocket, proxyHead) => {
      if (closed) {
        proxySocket.destroy();
        socket.destroy();
        return;
      }
      peers.add(proxySocket);
      proxySocket.once('close', () => peers.delete(proxySocket));
      const statusLine = `HTTP/1.1 ${response.statusCode ?? 101} ${
        response.statusMessage ?? 'Switching Protocols'
      }`;
      const headerLines = Object.entries(response.headers).map(([key, value]) => {
        const joined = Array.isArray(value) ? value.join(', ') : value;
        return joined === undefined ? '' : `${key}: ${joined}`;
      });
      socket.write(`${statusLine}\r\n${headerLines.filter(Boolean).join('\r\n')}\r\n\r\n`);
      if (proxyHead.length > 0) socket.write(proxyHead);
      if (head.length > 0) proxySocket.write(head);
      proxySocket.pipe(socket);
      socket.pipe(proxySocket);
      const drop = () => {
        proxySocket.destroy();
        socket.destroy();
      };
      proxySocket.on('error', drop);
      socket.on('error', drop);
      proxySocket.on('close', () => socket.destroy());
      socket.on('close', () => proxySocket.destroy());
    });
    proxyRequest.on('response', () => socket.destroy());
    proxyRequest.on('error', () => socket.destroy());
    proxyRequest.end();
  };
  return {
    handle,
    async close() {
      closed = true;
      const owned = [...requests, ...clients, ...peers];
      const receipts = owned.map(waitClosed);
      for (const request of requests) request.destroy();
      for (const socket of clients) socket.destroy();
      for (const socket of peers) socket.destroy();
      await Promise.all(receipts);
    }
  };
}
