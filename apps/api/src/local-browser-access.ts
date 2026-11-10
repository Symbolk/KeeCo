import {
  localBrowserOrigin,
  localBrowserAccessPage,
  browserAuthorize,
  browserRevoke,
  browserExchange,
  browserGrantCache,
  browserGrantKey,
  browserProofHeader,
  browserProofProtocol,
  type LocalHostProofPurpose
} from '@keeco/contracts/local-browser-access';
import { randomBytes } from 'node:crypto';
import type { Socket } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { SqliteLocalOwnerStore } from '@keeco/identity';
import { readSessionToken } from './session-auth.js';

export function registerLocalBrowserAccess(
  app: FastifyInstance,
  options: {
    origin: string;
    cookie: { name: string; secure: boolean };
    owners: SqliteLocalOwnerStore;
    bootstrapProofs?: { consume(proof: string, purpose: LocalHostProofPurpose): boolean };
  }
) {
  const browserOrigin = localBrowserOrigin(options.origin);
  const browserHost = new URL(browserOrigin).host;
  let pending: { ticket: string; expires: number } | null = null;
  const connections = new Set<Socket>();
  app.addHook('onRequest', async (request, reply) => {
    const token = readSessionToken(request.headers.cookie, options.cookie.name);
    const socket = request.socket;
    if (!token?.startsWith('browser.')) return;
    if (request.headers.host !== browserHost)
      return reply.code(403).send({ error: { code: 'local_origin_required' } });
    const upgrading = request.headers.upgrade?.toLowerCase() === 'websocket';
    const offered = (request.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((value) => value.trim());
    const proof = upgrading
      ? offered
          .find((value) => value.startsWith(browserProofProtocol))
          ?.slice(browserProofProtocol.length)
      : request.headers[browserProofHeader];
    // Reconstitute the session only inside the trusted listener. Reject a complete token
    // smuggled in as a cookie and remove duplicate cookie values before the normal guard.
    const remaining = (request.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part && part.split('=', 1)[0] !== options.cookie.name);
    if (
      /^browser\.[A-Za-z0-9_-]+$/.test(token) &&
      typeof proof === 'string' &&
      /^[A-Za-z0-9_-]{43}$/.test(proof)
    ) {
      remaining.unshift(`${options.cookie.name}=${token}.${proof}`);
    }
    request.headers.cookie = remaining.join('; ');
    if (!connections.has(socket)) {
      connections.add(socket);
      socket.once('close', () => connections.delete(socket));
    }
  });
  for (const path of [browserAuthorize, browserRevoke]) {
    app.post(path, async (request, reply) => {
      const proof = request.headers['x-keeco-local-proof'];
      if (
        request.headers.origin !== options.origin ||
        typeof proof !== 'string' ||
        !options.bootstrapProofs?.consume(
          proof,
          path === browserAuthorize ? 'authorize-browser' : 'revoke-browser'
        )
      )
        return reply.code(403).send({ error: { code: 'host_authorization_required' } });
      if (path === browserRevoke) {
        pending = null;
        await options.owners.revokeBrowserSessions();
        for (const socket of connections) socket.destroy();
        return reply.code(204).send();
      }
      pending = { ticket: randomBytes(32).toString('base64url'), expires: Date.now() + 90_000 };
      return { ticket: pending.ticket };
    });
  }
  app.post(browserExchange, async (request, reply) => {
    const ticket = request.headers['x-keeco-browser-ticket'];
    if (
      request.headers.origin !== browserOrigin ||
      !pending ||
      ticket !== pending.ticket ||
      pending.expires <= Date.now()
    ) {
      return reply.code(403).send({ error: { code: 'browser_authorization_required' } });
    }
    // Spend the ticket and enqueue issuance before yielding. Revocation uses the same store lock.
    pending = null;
    const session = await options.owners.issueBrowserSession({
      ip: request.ip,
      userAgent: request.headers['user-agent'] ?? null
    });
    const [prefix, cookiePart, proof] = session.token.split('.');
    const maxAge = Math.max(
      0,
      Math.floor((Date.parse(session.session.expiresAt) - Date.now()) / 1000)
    );
    return reply
      .header(
        'set-cookie',
        `${options.cookie.name}=${prefix}.${cookiePart}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${options.cookie.secure ? '; Secure' : ''}`
      )
      .header('cache-control', 'no-store')
      .send({ proof });
  });

  // Remove the fragment before loading any application code, assets or outgoing links.
  app.get(localBrowserAccessPage, async (_request, reply) => {
    const nonce = randomBytes(18).toString('base64');
    return reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .header(
        'content-security-policy',
        `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
      )
      .send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KeeCo</title><p role="status">正在打开 KeeCo…</p><script nonce="${nonce}">
      (async () => {
        const ticket = location.hash.slice(1);
        history.replaceState(null, '', location.pathname);
        try {
          if (/^[A-Za-z0-9_-]{43}$/.test(ticket)) {
            const response = await fetch('${browserExchange}', {method:'POST', credentials:'same-origin', headers:{'x-keeco-browser-ticket':ticket}});
            if (response.ok) {
              const { proof } = await response.json();
              if (!/^[A-Za-z0-9_-]{43}$/.test(proof)) throw new Error();
              await navigator.serviceWorker.register('/keeco-notifications-sw.js', {scope:'/', updateViaCache:'none'});
              await navigator.serviceWorker.ready;
              const cache = await caches.open('${browserGrantCache}');
              await cache.put('${browserGrantKey}', new Response(proof));
              if (typeof BroadcastChannel !== 'undefined') {
                const channel = new BroadcastChannel('${browserGrantCache}');
                channel.postMessage('changed'); channel.close();
              }
              return location.replace('/');
            }
          }
        } catch {}
        document.querySelector('p').textContent = /^en/i.test(navigator.language) ? 'In the KeeCo desktop app, choose KeeCo → Authorize and Open in Browser again.' : '请在 KeeCo 桌面菜单中重新选择“授权并在浏览器打开”。';
      })();
      </script></html>`);
  });
}
