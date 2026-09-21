import { Resolver } from 'node:dns/promises';
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type Socket } from 'node:net';
import type { Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { ACLPolicy } from './types.js';
import { WebSearchError } from './types.js';
import {
  blockedMetadata,
  canonicalAddress,
  hostInList,
  nonPublicAddress,
  normalizeHost,
  parseTarget
} from './security.js';

export interface AddressResolver {
  resolve(host: string, signal: AbortSignal): Promise<string[]>;
}
export class DNSAddressResolver implements AddressResolver {
  async resolve(host: string, signal: AbortSignal): Promise<string[]> {
    signal.throwIfAborted();
    const resolver = new Resolver({ timeout: 2000, tries: 2 });
    const abort = (): void => resolver.cancel();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const results = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
      signal.throwIfAborted();
      const addresses = results.flatMap((result) =>
        result.status === 'fulfilled' ? result.value : []
      );
      if (!addresses.length || addresses.length > 64)
        throw new WebSearchError('policy_denied', 'dns_unavailable');
      return addresses;
    } finally {
      signal.removeEventListener('abort', abort);
      resolver.cancel();
    }
  }
}
export interface EgressExceptionPort {
  /** Only trusted deployment policy can approve a nonstandard port; never request input. */
  allow(input: {
    tenantId: string;
    origin: string;
    host: string;
    port: number;
    purpose: 'fetch' | 'provider' | 'siem';
  }): Promise<boolean>;
}
export interface NetworkObservation {
  /** Requests actually handed to a socket (request.end returned), including redirect hops and failed attempts. */
  requestCount: number;
  /** Decoded response bytes actually read, including chunks beyond the retained limit. */
  bytes: number;
  /** Bytes our client sockets wrote, measured per one-use socket after it closed. */
  sentBytes: number;
}
export interface NetworkRequest {
  tenantId: string;
  url: string;
  policy(): Promise<ACLPolicy>;
  signal: AbortSignal;
  purpose: 'fetch' | 'provider' | 'siem';
  limit: number;
  allowTruncation: boolean;
  method?: 'GET' | 'POST';
  body?: string;
  /** Providers/SIEM refuse redirects, so no credential or event follows a different origin. */
  redirects?: boolean;
  /** Trusted per-operation accounting accumulator; updated at actual send/read boundaries. */
  observation?: NetworkObservation;
}
export interface NetworkResponse {
  statusCode: number;
  contentType: string;
  body: Buffer;
  finalUrl: string;
  truncated: boolean;
  /** Recheck the already-observed destinations before publishing their result. */
  revalidate(): Promise<void>;
}
/** One-use, pinned-IP sockets; no DNS-to-connect gap, proxy, automatic redirect or pooled socket. */
export class SafeWebTransport {
  private readonly controllers = new Set<AbortController>();
  private readonly jobs = new Set<Promise<unknown>>();
  private closing: Promise<void> | null = null;
  private closed = false;
  constructor(
    private readonly options: { resolver?: AddressResolver; exceptions?: EgressExceptionPort } = {}
  ) {}

  request(input: NetworkRequest): Promise<NetworkResponse> {
    if (this.closed) return Promise.reject(new WebSearchError('unavailable'));
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 2 * 1024 * 1024)
      return Promise.reject(new WebSearchError('invalid_request'));
    const controller = new AbortController();
    this.controllers.add(controller);
    const signal = AbortSignal.any([input.signal, controller.signal]);
    const work = this.follow({ ...input, signal }).finally(() => {
      this.controllers.delete(controller);
      this.jobs.delete(work);
    });
    this.jobs.add(work);
    return work;
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    for (const controller of this.controllers) controller.abort();
    this.closing = Promise.allSettled([...this.jobs]).then(() => undefined);
    return this.closing;
  }
  private async follow(input: NetworkRequest): Promise<NetworkResponse> {
    let url = parseTarget(input.url);
    const checks: Array<() => Promise<void>> = [];
    for (let hop = 0; hop <= 5; hop += 1) {
      input.signal.throwIfAborted();
      const host = normalizeHost(url.hostname);
      if (blockedMetadata(host)) throw new WebSearchError('policy_denied', 'ssrf_blocked');
      const port = Number(url.port || (url.protocol === 'https:' ? '443' : '80'));
      if (
        ![80, 443].includes(port) &&
        !(await this.options.exceptions?.allow({
          tenantId: input.tenantId,
          origin: url.origin,
          host,
          port,
          purpose: input.purpose
        }))
      )
        throw new WebSearchError('policy_denied', 'ssrf_blocked');
      const addresses = isIP(host)
        ? [host]
        : await (this.options.resolver ?? new DNSAddressResolver()).resolve(host, input.signal);
      if (!addresses.length || addresses.length > 64 || addresses.some((ip) => !isIP(ip)))
        throw new WebSearchError('policy_denied', 'dns_unavailable');
      if (addresses.some(blockedMetadata))
        throw new WebSearchError('policy_denied', 'ssrf_blocked');
      const internal =
        addresses.some(nonPublicAddress) ||
        /(?:^localhost$|\.(?:localhost|local|internal|intranet|corp)$)/i.test(host);
      // Retain the exact observed destinations, not a second DNS answer.
      const observedOrigin = url.origin;
      const validateCurrent = async (): Promise<void> => {
        input.signal.throwIfAborted();
        if (
          ![80, 443].includes(port) &&
          !(await this.options.exceptions?.allow({
            tenantId: input.tenantId,
            origin: observedOrigin,
            host,
            port,
            purpose: input.purpose
          }))
        )
          throw new WebSearchError('policy_denied', 'ssrf_blocked');
        const latest = await input.policy();
        input.signal.throwIfAborted();
        if (internal && !hostInList(host, latest.internalWhitelist))
          throw new WebSearchError('policy_denied', 'ssrf_blocked');
        if (!internal && hostInList(host, latest.internetBlacklist))
          throw new WebSearchError('policy_denied', 'acl_denied');
      };
      // Egress approval can change while DNS is in flight. Recheck immediately
      // before the request is created, together with the same current ACL.
      await validateCurrent();
      checks.push(validateCurrent);
      const result = await this.one(input, url, addresses[0]!);
      if (result.location !== null) {
        if (!input.redirects || hop === 5)
          throw new WebSearchError('policy_denied', 'redirect_blocked');
        try {
          url = parseTarget(new URL(result.location, url).href);
        } catch {
          throw new WebSearchError('policy_denied', 'invalid_url');
        }
        continue;
      }
      return {
        statusCode: result.statusCode,
        contentType: result.contentType,
        body: result.body,
        finalUrl: url.href,
        truncated: result.truncated,
        revalidate: async () => {
          for (const check of checks) await check();
        }
      };
    }
    throw new WebSearchError('policy_denied', 'redirect_blocked');
  }
  private async one(
    input: NetworkRequest,
    url: URL,
    address: string
  ): Promise<Omit<NetworkResponse, 'revalidate'> & { location: string | null }> {
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let decoder: Transform | undefined;
    let clientSocket: Socket | undefined;
    let socketClosed: Promise<void> = Promise.resolve();
    let requestClosed: Promise<void> = Promise.resolve();
    try {
      response = await new Promise<IncomingMessage>((resolve, reject) => {
        const requester = url.protocol === 'https:' ? httpsRequest : httpRequest;
        request = requester({
          protocol: url.protocol,
          hostname: address,
          port: url.port || undefined,
          method: input.method ?? 'GET',
          path: `${url.pathname}${url.search}`,
          agent: false,
          servername: isIP(normalizeHost(url.hostname)) ? undefined : normalizeHost(url.hostname),
          rejectUnauthorized: true,
          signal: input.signal,
          maxHeaderSize: 16 * 1024,
          headers: {
            Host: url.host,
            'User-Agent': 'KeeCo-WebSearch-Gateway/0.1',
            Accept: 'text/html,application/xhtml+xml,text/plain,application/json,*/*',
            'Accept-Encoding': 'identity',
            Connection: 'close',
            ...(input.body === undefined
              ? {}
              : {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(input.body)
                })
          }
        });
        requestClosed = new Promise<void>((done) => request!.once('close', done));
        request.once('socket', (socket) => {
          clientSocket = socket;
          socketClosed = new Promise<void>((done) => socket.once('close', () => done()));
          socket.once('connect', () => {
            if (canonicalAddress(socket.remoteAddress ?? '') !== canonicalAddress(address))
              request?.destroy(new Error('destination mismatch'));
          });
        });
        request.once('response', resolve);
        request.on('error', () => {
          decoder?.destroy();
          reject(new WebSearchError('upstream_error'));
        });
        request.end(input.body);
        if (input.observation) input.observation.requestCount += 1;
      });
      const statusCode = response.statusCode ?? 502;
      const location = [301, 302, 303, 307, 308].includes(statusCode)
        ? (response.headers.location ?? null)
        : null;
      if (location !== null)
        return {
          statusCode,
          contentType: '',
          body: Buffer.alloc(0),
          finalUrl: url.href,
          truncated: false,
          location
        };
      const encoding = (response.headers['content-encoding'] ?? 'identity').toLowerCase();
      if (!['identity', 'gzip', 'deflate', 'br'].includes(encoding))
        throw new WebSearchError('upstream_error');
      decoder =
        encoding === 'gzip'
          ? createGunzip()
          : encoding === 'deflate'
            ? createInflate()
            : encoding === 'br'
              ? createBrotliDecompress()
              : undefined;
      let wireBytes = 0;
      response.on('data', (chunk: Buffer) => {
        wireBytes += chunk.length;
        if (wireBytes > 2 * 1024 * 1024 + 65536) {
          decoder?.destroy(new WebSearchError('upstream_error'));
          response?.destroy(new WebSearchError('upstream_error'));
        }
      });
      response.on('error', () => decoder?.destroy(new WebSearchError('upstream_error')));
      const stream = decoder ? response.pipe(decoder) : response;
      stream.on('data', (chunk: Buffer) => {
        if (input.observation) input.observation.bytes += chunk.length;
      });
      const chunks: Buffer[] = [];
      let total = 0;
      let truncated = false;
      for await (const value of stream) {
        input.signal.throwIfAborted();
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value as Uint8Array);
        const take = Math.min(chunk.length, Math.max(0, input.limit - total));
        if (take > 0) chunks.push(chunk.subarray(0, take));
        total += chunk.length;
        if (total > input.limit) {
          if (!input.allowTruncation)
            throw new WebSearchError('upstream_error', 'response_too_large');
          truncated = true;
          break;
        }
      }
      input.signal.throwIfAborted();
      return {
        statusCode,
        contentType: (response.headers['content-type'] ?? '').split(';')[0]!.trim(),
        body: Buffer.concat(chunks),
        finalUrl: url.href,
        truncated,
        location: null
      };
    } catch (error) {
      // An aborted socket surfaces as a request error first; report the cancellation, not the peer.
      if (input.signal.aborted) throw new WebSearchError('cancelled');
      if (error instanceof WebSearchError) throw error;
      throw new WebSearchError('upstream_error');
    } finally {
      decoder?.destroy();
      response?.destroy();
      request?.destroy();
      await Promise.all([requestClosed, socketClosed]);
      // Node retains the closed one-use socket's counter; agent:false means it carried only this request.
      const written = clientSocket?.bytesWritten;
      if (input.observation && typeof written === 'number' && Number.isFinite(written))
        input.observation.sentBytes += written;
    }
  }
}
