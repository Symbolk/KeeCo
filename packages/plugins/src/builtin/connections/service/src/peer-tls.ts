import { createHash, X509Certificate } from 'node:crypto';
import { Agent, createServer, request, type Server } from 'node:https';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import { connect, type TLSSocket, type ConnectionOptions } from 'node:tls';
import { generate } from 'selfsigned';
import { isEntityId } from '@keeco/ids';
import { PeerTrustError, type PeerCertificate, type LocalPeerDevice } from '@keeco/identity';

/** Certificate pins are checked before HTTP data is sent. A name/IP is not a trust anchor. */
export function readPeerCertificate(pem: string, now = Date.now()): PeerCertificate {
  try {
    const cert = new X509Certificate(pem);
    const deviceId = cert.subject.replace(/^CN=/, '');
    if (
      !isEntityId(deviceId) ||
      cert.subject !== `CN=${deviceId}` ||
      cert.issuer !== cert.subject ||
      cert.ca ||
      !cert.verify(cert.publicKey) ||
      cert.publicKey.asymmetricKeyType !== 'ec' ||
      cert.publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
      Date.parse(cert.validFrom) > now ||
      Date.parse(cert.validTo) <= now
    )
      throw new Error();
    return {
      deviceId,
      certificate: cert.toString(),
      fingerprint: cert.fingerprint256.replaceAll(':', '').toLowerCase()
    };
  } catch {
    throw new PeerTrustError('peer_certificate_invalid');
  }
}

export async function generatePeerCertificate(deviceId: string) {
  const pair = await generate([{ name: 'commonName', value: deviceId }], {
    keyType: 'ec',
    curve: 'P-256',
    algorithm: 'sha256',
    notBeforeDate: new Date(Date.now() - 60_000),
    notAfterDate: new Date(Date.now() + 365 * 86400_000),
    extensions: [
      { name: 'basicConstraints', cA: false, critical: true },
      { name: 'keyUsage', digitalSignature: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true, clientAuth: true }
    ]
  });
  return { ...readPeerCertificate(pair.cert), privateKey: pair.private };
}

export function peerEndpoint(endpoint: string): URL {
  try {
    const url = new URL(endpoint);
    if (
      url.protocol !== 'https:' ||
      url.origin !== endpoint ||
      isIP(url.hostname) !== 4 ||
      !url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url;
  } catch {
    throw new PeerTrustError('peer_endpoint_invalid', 400);
  }
}

export async function peerTlsRequest(input: {
  endpoint: string;
  localAddress?: string;
  socket?: Duplex;
  certificate: string;
  privateKey: string;
  peerCertificate: string;
  path: string;
  body: unknown;
  token?: string;
  responseLimit?: number;
  binaryResponse?: boolean;
  signal?: AbortSignal;
}): Promise<unknown> {
  const url = peerEndpoint(input.endpoint);
  const expected = readPeerCertificate(input.peerCertificate);
  const payload = Buffer.from(JSON.stringify(input.body));
  if (payload.length > 32768 || !/^\/v1\/[a-z/]+$/.test(input.path))
    throw new PeerTrustError('peer_request_invalid', 400);
  const agent = input.socket ? new Agent({ keepAlive: false }) : undefined;
  if (agent)
    agent.createConnection = (options: ConnectionOptions) =>
      connect({ ...options, socket: input.socket! });
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname,
        port: Number(url.port),
        localAddress: input.localAddress,
        method: 'POST',
        path: input.path,
        agent: agent ?? false,
        minVersion: 'TLSv1.3',
        maxVersion: 'TLSv1.3',
        cert: input.certificate,
        key: input.privateKey,
        ca: expected.certificate,
        rejectUnauthorized: true,
        checkServerIdentity: (_hostname, cert) => {
          try {
            const actual = readPeerCertificate(new X509Certificate(cert.raw).toString());
            if (actual.fingerprint !== expected.fingerprint) throw new Error();
            return undefined;
          } catch {
            return new Error('peer_certificate_mismatch');
          }
        },
        signal: AbortSignal.any([
          AbortSignal.timeout(5000),
          ...(input.signal ? [input.signal] : [])
        ]),
        headers: {
          'content-type': 'application/json',
          'content-length': payload.length,
          ...(input.token ? { authorization: `Bearer ${input.token}` } : {})
        }
      },
      (response) => {
        const parts: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (
            size >
            Math.min(
              input.responseLimit ?? (input.binaryResponse ? 262144 : 65536),
              input.binaryResponse ? 262144 : input.path === '/v1/sessions/request' ? 1048576 : 65536
            )
          ) {
            response.destroy();
            req.destroy(new Error('peer_response_too_large'));
          } else parts.push(chunk);
        });
        response.on('error', () => reject(new PeerTrustError('peer_transport_unavailable', 503)));
        response.on('end', () => {
          try {
            if (response.statusCode === 200 && input.binaryResponse) {
              if (response.headers['content-type'] !== 'application/octet-stream')
                throw new Error('binary_required');
              const bytes = Buffer.concat(parts);
              if (
                response.headers['content-digest'] !==
                'sha-256=:' + createHash('sha256').update(bytes).digest('base64') + ':'
              )
                throw new Error('digest_mismatch');
              resolve(bytes);
              return;
            }
            const value: unknown = JSON.parse(Buffer.concat(parts).toString());
            if (response.statusCode !== 200) {
              const code =
                typeof value === 'object' &&
                value !== null &&
                'error' in value &&
                typeof value.error === 'object' &&
                value.error !== null &&
                'code' in value.error &&
                typeof value.error.code === 'string' &&
                /^peer_[a-z_]{1,60}$/.test(value.error.code)
                  ? value.error.code
                  : 'peer_remote_rejected';
              reject(new PeerTrustError(code, response.statusCode ?? 502));
            } else resolve(value);
          } catch {
            reject(new PeerTrustError('peer_response_invalid', 502));
          }
        });
      }
    );
    req.on('error', () => reject(new PeerTrustError('peer_tls_connection_failed', 503)));
    req.end(payload);
  });
}

export interface PeerTlsListener {
  port: number;
  accept(socket: Duplex): void;
  close(): Promise<void>;
}
export async function openPeerTlsListener(input: {
  device: LocalPeerDevice;
  privateKey: string;
  address: string;
  port: number;
  handle(
    path: string,
    body: unknown,
    peer: PeerCertificate,
    remoteAddress: string,
    token: string | null
  ): Promise<unknown>;
}): Promise<PeerTlsListener> {
  let closing = false;
  const sockets = new Set<Duplex>();
  const active = new Set<Promise<void>>();
  let dataRequests = 0;
  const rates = new Map<string, { since: number; count: number }>();
  const server: Server = createServer(
    {
      cert: input.device.certificate,
      key: input.privateKey,
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      requestCert: true,
      // Unknown self-signed clients may request pairing only. TLS verifies possession;
      // the handler below must resolve a pinned, live relationship for every other operation.
      rejectUnauthorized: false,
      handshakeTimeout: 5000,
      maxHeaderSize: 8192
    },
    (req, res) => {
      const work = (async () => {
        let dataRequest = false;
        try {
          dataRequest = [
            '/v1/files/snapshot',
            '/v1/files/chunk',
            '/v1/sync/content/prepare',
            '/v1/sync/content/chunk',
            '/v1/sync/content/status',
            '/v1/handoff/prepare',
            '/v1/handoff/chunk',
            '/v1/handoff/status'
          ].includes(req.url ?? '');
          if (dataRequest) {
            if (dataRequests >= 2) {
              dataRequest = false;
              throw new PeerTrustError('peer_rate_limited', 429);
            }
            dataRequests++;
          }
          if (
            closing ||
            req.method !== 'POST' ||
            req.headers.origin ||
            req.headers['content-type'] !== 'application/json' ||
            req.url?.includes('?')
          )
            throw new PeerTrustError('peer_request_invalid', 400);
          const socket = req.socket as TLSSocket;
          const certificate = socket.getPeerX509Certificate();
          if (!certificate || socket.getProtocol() !== 'TLSv1.3')
            throw new PeerTrustError('peer_certificate_required', 401);
          const peer = readPeerCertificate(certificate.toString());
          const remote = socket.remoteAddress ?? '';
          const sessionRequest = req.url === '/v1/sessions/request';
          const rateKey = peer.fingerprint + (dataRequest ? ':data' : sessionRequest ? ':session' : ':control');
          const now = Date.now();
          for (const [key, rate] of rates) if (rate.since + 60_000 <= now) rates.delete(key);
          const rate = rates.get(rateKey) ?? { since: now, count: 0 };
          if (++rate.count > (dataRequest ? 512 : sessionRequest ? 180 : 60) || (!rates.has(rateKey) && rates.size >= 128))
            throw new PeerTrustError('peer_rate_limited', 429);
          rates.set(rateKey, rate);
          const parts: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 32768) throw new PeerTrustError('peer_request_too_large', 413);
            parts.push(Buffer.from(chunk));
          }
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(parts).toString());
          } catch {
            throw new PeerTrustError('peer_request_invalid', 400);
          }
          if (closing) throw new PeerTrustError('peer_listener_stopped', 503);
          const authorization = req.headers.authorization;
          const token =
            authorization && /^Bearer [A-Za-z0-9_-]{43}$/.test(authorization)
              ? authorization.slice(7)
              : null;
          const value = await input.handle(req.url ?? '', body, peer, remote, token);
          if (Buffer.isBuffer(value)) {
            if (value.length > 262144) throw new PeerTrustError('peer_response_too_large', 413);
            res.writeHead(200, {
              'content-type': 'application/octet-stream',
              'content-length': value.length,
              'content-digest':
                'sha-256=:' + createHash('sha256').update(value).digest('base64') + ':',
              'cache-control': 'no-store',
              connection: 'close'
            });
            res.end(value);
            return;
          }
          const json = JSON.stringify(value);
          if (req.url === '/v1/sessions/request' && Buffer.byteLength(json) > 1048576) throw new PeerTrustError('peer_response_too_large', 413);
          res.writeHead(200, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            connection: 'close'
          });
          res.end(json);
        } catch (error) {
          const failure =
            error instanceof PeerTrustError
              ? error
              : new PeerTrustError('peer_service_unavailable', 503);
          if (!res.headersSent)
            res.writeHead(failure.statusCode, {
              'content-type': 'application/json',
              'cache-control': 'no-store',
              connection: 'close'
            });
          res.end(
            JSON.stringify({
              error: {
                code: failure.code,
                ...(failure.code === 'peer_version_unsupported' ? { supportedVersions: [1] } : {})
              }
            })
          );
        } finally {
          if (dataRequest) dataRequests--;
        }
      })();
      active.add(work);
      void work.finally(() => active.delete(work));
    }
  );
  server.maxConnections = 32;
  server.maxHeadersCount = 16;
  server.headersTimeout = 5000;
  server.requestTimeout = 10_000;
  server.keepAliveTimeout = 1000;
  server.maxRequestsPerSocket = 1;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => {
      for (const socket of sockets) socket.destroy();
      reject(error);
    };
    server.once('error', failed);
    server.listen(input.port, input.address, () => {
      server.removeListener('error', failed);
      resolve();
    });
  });
  server.on('error', () => {
    closing = true;
    for (const socket of sockets) socket.destroy();
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new PeerTrustError('peer_listener_failed', 503);
  let closePromise: Promise<void> | undefined;
  return {
    port: address.port,
    accept(socket) {
      if (closing || sockets.size >= 32) {
        socket.destroy();
        return;
      }
      server.emit('connection', socket);
    },
    close: () =>
      (closePromise ??= (async () => {
        closing = true;
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        for (const socket of sockets) socket.destroy();
        await closed;
        await Promise.allSettled(active);
      })())
  };
}
