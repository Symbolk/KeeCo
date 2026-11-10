import { newEntityId } from '@keeco/ids';
import { pageMetadata } from './page-metadata.js';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import type {
  ACLPolicy,
  AuditEvent,
  AuditPort,
  AuthorizationOperation,
  CredentialCodec,
  FetchResponse,
  PolicyInput,
  PolicyRecord,
  PolicyStore,
  RatePort,
  SearchResponse,
  TenantPolicy,
  UsagePort,
  WebSearchUsageStatus,
  WebSearchActor,
  WebSearchAuthorization
} from './types.js';
import { policyView, SECURITY_MODULES, WebSearchError } from './types.js';
import { checkContent, cleanBody, normalizeHosts, parseTarget } from './security.js';
import { DNSAddressResolver, SafeWebTransport, type NetworkObservation } from './network.js';
import { parseSearchResults } from './providers.js';

const hostList = z.array(z.string().max(253)).max(256);
export const aclInputSchema = z.strictObject({
  internetBlacklist: hostList.optional(),
  internalWhitelist: hostList.optional()
});
export const policyInputSchema = aclInputSchema.extend({
  providerKind: z.enum(['duckduckgo', 'serpapi', 'bing']).optional(),
  providerEnabled: z.boolean().optional(),
  providerApiKey: z.string().max(8192).optional(),
  clearProviderApiKey: z.boolean().optional(),
  userRateLimitPerMinute: z.number().int().min(0).max(1000000).optional(),
  tenantRateLimitPerMinute: z.number().int().min(0).max(10000000).optional(),
  siemWebhookUrl: z.string().max(8192).optional()
});
export const searchInputSchema = z.strictObject({
  query: z.string().trim().min(1).max(8192),
  maxResults: z.number().int().optional()
});
export const fetchInputSchema = z.strictObject({
  url: z.string().trim().min(1).max(8192),
  maxBytes: z.number().int().optional()
});

export interface WebSearchOptions {
  store: PolicyStore | null;
  authorization: WebSearchAuthorization | null;
  audit: AuditPort | null;
  rate: RatePort | null;
  usage: UsagePort | null;
  credentials: CredentialCodec | null;
  /** Ownership transfers to this service; do not share a transport with unrelated services. */
  transport?: SafeWebTransport;
  /** Deployment-owned DNS servers; all resolved addresses still pass the transport ACL. */
  dnsServers?: readonly string[];
  /** Deployment-owned HTTP(S) proxy; target DNS belongs to the proxy. */
  proxyUrl?: string | undefined;
  proxyMode?: 'auto' | 'direct' | 'proxy' | undefined;
  noProxy?: string | undefined;
  /** Authenticates the configured tenant notification destination, never a manufactured user. */
  siemAuthorization?: {
    authorize(tenantId: string, url: string, signal: AbortSignal): Promise<boolean>;
  };
  maxConcurrent?: number;
  queueLimit?: number;
  timeoutMs?: number;
  now?: () => Date;
}
interface Waiter {
  start(): void;
  reject(error: Error): void;
}
export class WebSearchService {
  private readonly transport: SafeWebTransport;
  private readonly maxConcurrent: number;
  private readonly queueLimit: number;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  private readonly controllers = new Set<AbortController>();
  private readonly jobs = new Set<Promise<unknown>>();
  private readonly queue: Waiter[] = [];
  private active = 0;
  private closed = false;
  private closing: Promise<void> | null = null;
  private flushing = false;
  constructor(private readonly options: WebSearchOptions) {
    this.transport =
      options.transport ??
      new SafeWebTransport({
        resolver: new DNSAddressResolver(options.dnsServers),
        proxyUrl: options.proxyUrl,
        proxyMode: options.proxyMode,
        noProxy: options.noProxy
      });
    this.maxConcurrent = options.maxConcurrent ?? 8;
    this.queueLimit = options.queueLimit ?? 64;
    this.timeoutMs = options.timeoutMs ?? 30000;
    this.now = options.now ?? (() => new Date());
    if (
      !Number.isInteger(this.maxConcurrent) ||
      this.maxConcurrent < 1 ||
      this.maxConcurrent > 64 ||
      !Number.isInteger(this.queueLimit) ||
      this.queueLimit < 0 ||
      this.queueLimit > 1024 ||
      !Number.isInteger(this.timeoutMs) ||
      this.timeoutMs < 1 ||
      this.timeoutMs > 30000
    )
      throw new Error('invalid WebSearch capacity');
  }
  private store(): PolicyStore {
    if (!this.options.store) throw new WebSearchError('unavailable');
    return this.options.store;
  }
  private audit(): AuditPort {
    if (!this.options.audit) throw new WebSearchError('unavailable');
    return this.options.audit;
  }
  private async authorize(
    actor: WebSearchActor,
    operation: AuthorizationOperation,
    signal: AbortSignal
  ): Promise<void> {
    signal.throwIfAborted();
    if (
      !actor.tenantId ||
      !actor.workspaceId ||
      !actor.subject.id ||
      !['user', 'service'].includes(actor.subject.kind)
    )
      throw new WebSearchError('authentication_error');
    if (!this.options.authorization) throw new WebSearchError('unavailable');
    if (!(await this.options.authorization.authorize(actor, operation, signal)))
      throw new WebSearchError('policy_denied', 'not_authorized');
    signal.throwIfAborted();
  }
  private event(
    actor: WebSearchActor,
    action: string,
    payload: Record<string, unknown>,
    id = newEntityId()
  ): AuditEvent {
    return {
      id,
      tenantId: actor.tenantId,
      subject: { ...actor.subject },
      action,
      resourceId: actor.instanceId ?? actor.subject.id,
      at: this.now().toISOString(),
      payload
    };
  }
  private run<T>(work: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
    if (this.closed) return Promise.reject(new WebSearchError('unavailable'));
    if (this.active >= this.maxConcurrent && this.queue.length >= this.queueLimit)
      return Promise.reject(new WebSearchError('queue_full'));
    const controller = new AbortController();
    this.controllers.add(controller);
    const signal = parent ? AbortSignal.any([controller.signal, parent]) : controller.signal;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new WebSearchError('deadline_exceeded'));
    }, this.timeoutMs);
    const acquired = new Promise<void>((resolve, reject) => {
      let admitted = false;
      const onAbort = (): void => {
        if (admitted) return;
        const index = this.queue.indexOf(waiter);
        if (index >= 0) this.queue.splice(index, 1);
        signal.removeEventListener('abort', onAbort);
        reject(new WebSearchError(timedOut ? 'deadline_exceeded' : 'cancelled'));
      };
      const waiter: Waiter = {
        start: () => {
          if (signal.aborted) {
            onAbort();
            return;
          }
          admitted = true;
          this.active += 1;
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        reject
      };
      if (signal.aborted) onAbort();
      else if (this.active < this.maxConcurrent) waiter.start();
      else {
        this.queue.push(waiter);
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    let ownsSlot = false;
    const task = acquired
      .then(async () => {
        ownsSlot = true;
        return work(signal);
      })
      .catch((error: unknown) => {
        if (signal.aborted) throw new WebSearchError(timedOut ? 'deadline_exceeded' : 'cancelled');
        if (error instanceof WebSearchError) throw error;
        throw new WebSearchError('unavailable');
      })
      .finally(() => {
        clearTimeout(timer);
        this.controllers.delete(controller);
        this.jobs.delete(task);
        if (ownsSlot) this.active -= 1;
        while (!this.closed && this.active < this.maxConcurrent && this.queue.length)
          this.queue.shift()!.start();
      });
    this.jobs.add(task);
    return task;
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    for (const controller of this.controllers) controller.abort();
    this.closing = Promise.allSettled([this.transport.close(), ...this.jobs]).then(() => undefined);
    return this.closing;
  }
  getPolicy(actor: WebSearchActor, signal?: AbortSignal): Promise<TenantPolicy> {
    return this.run(async (active) => {
      await this.authorize(actor, 'workspace.access', active);
      const view = policyView(await this.store().read(actor.tenantId));
      await this.authorize(actor, 'workspace.access', active);
      return view;
    }, signal);
  }
  getACL(actor: WebSearchActor, signal?: AbortSignal): Promise<ACLPolicy> {
    return this.getPolicy(actor, signal).then(({ internetBlacklist, internalWhitelist }) => ({
      internetBlacklist,
      internalWhitelist
    }));
  }
  overview(
    actor: WebSearchActor,
    signal?: AbortSignal
  ): Promise<{ modules: typeof SECURITY_MODULES }> {
    return this.run(async (active) => {
      await this.authorize(actor, 'workspace.access', active);
      if (!this.options.rate || !this.options.usage || !this.options.audit || !this.options.store)
        throw new WebSearchError('unavailable');
      return { modules: structuredClone(SECURITY_MODULES) };
    }, signal);
  }
  putPolicy(
    actor: WebSearchActor,
    input: PolicyInput,
    signal?: AbortSignal
  ): Promise<TenantPolicy> {
    return this.updatePolicy(actor, input, false, signal);
  }
  putACL(
    actor: WebSearchActor,
    input: Partial<ACLPolicy>,
    signal?: AbortSignal
  ): Promise<ACLPolicy> {
    return this.updatePolicy(actor, input, true, signal).then(
      ({ internetBlacklist, internalWhitelist }) => ({ internetBlacklist, internalWhitelist })
    );
  }
  private updatePolicy(
    actor: WebSearchActor,
    input: PolicyInput,
    aclOnly: boolean,
    parent?: AbortSignal
  ): Promise<TenantPolicy> {
    return this.run(async (signal) => {
      await this.authorize(actor, 'websearch.manage', signal);
      const parsed = (aclOnly ? aclInputSchema : policyInputSchema).safeParse(input);
      if (!parsed.success) throw new WebSearchError('invalid_request');
      const update = policyInputSchema.parse(parsed.data);
      return this.store().transaction(actor.tenantId, async (tx) => {
        await this.authorize(actor, 'websearch.manage', signal);
        const record = await tx.read();
        record.internetBlacklist = normalizeHosts(update.internetBlacklist ?? []);
        record.internalWhitelist = normalizeHosts(update.internalWhitelist ?? []);
        if (!aclOnly) {
          const kind = update.providerKind ?? 'duckduckgo';
          if (kind !== 'duckduckgo' && kind !== 'serpapi' && kind !== 'bing')
            throw new WebSearchError('invalid_request');
          const provider = await this.store().provider(kind);
          if (!provider) throw new WebSearchError('unavailable');
          record.providerKind = kind;
          record.providerEnabled = update.providerEnabled ?? record.providerEnabled;
          if (update.userRateLimitPerMinute)
            record.userRateLimitPerMinute = update.userRateLimitPerMinute;
          if (update.tenantRateLimitPerMinute)
            record.tenantRateLimitPerMinute = update.tenantRateLimitPerMinute;
          const webhook = update.siemWebhookUrl?.trim() ?? '';
          if (webhook) {
            parseTarget(webhook);
            if (
              !this.options.siemAuthorization ||
              !(await this.options.siemAuthorization.authorize(actor.tenantId, webhook, signal))
            )
              throw new WebSearchError('policy_denied', 'siem_destination_denied');
          }
          record.siemWebhookUrl = webhook;
          const secret = update.providerApiKey?.trim() ?? '';
          if (update.clearProviderApiKey) {
            record.credentialRef = null;
            record.credentialProvider = null;
            record.providerCredentialPreview = '';
          } else if (secret) {
            if (!this.options.credentials) throw new WebSearchError('unavailable');
            record.credentialRef = await this.options.credentials.seal(
              {
                tenantId: actor.tenantId,
                provider: kind,
                origin: parseTarget(provider.endpoint).origin
              },
              secret
            );
            record.credentialProvider = kind;
            const chars = [...secret];
            record.providerCredentialPreview =
              chars.length <= 4
                ? '*'.repeat(chars.length)
                : chars.length <= 8
                  ? `${chars.slice(0, 4).join('')}***`
                  : `${chars.slice(0, 4).join('')}***${chars.slice(-4).join('')}`;
          }
        }
        record.revision += 1;
        await tx.save(record);
        const view = policyView(record);
        // Do not audit ciphertext, API key, URL query values or previews.
        await this.audit().record(
          this.event(actor, aclOnly ? 'websearch.acl.update' : 'websearch.policy.update', {
            revision: record.revision,
            providerKind: record.providerKind,
            providerEnabled: record.providerEnabled,
            blacklistCount: record.internetBlacklist.length,
            whitelistCount: record.internalWhitelist.length,
            hasProviderCredential: view.hasProviderCredential
          }),
          tx
        );
        await this.authorize(actor, 'websearch.manage', signal);
        return view;
      });
    }, parent);
  }
  search(
    actor: WebSearchActor,
    input: { query: string; maxResults?: number },
    signal?: AbortSignal
  ): Promise<SearchResponse> {
    const parsed = searchInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new WebSearchError('invalid_request'));
    const query = parsed.data.query;
    const max = Math.min(
      parsed.data.maxResults && parsed.data.maxResults > 0 ? parsed.data.maxResults : 5,
      20
    );
    return this.execute(
      actor,
      'search',
      query,
      async (policy, current, active, observation) => {
        if (!policy.providerEnabled)
          throw new WebSearchError('upstream_error', 'provider_disabled');
        const provider = await this.store().provider(policy.providerKind);
        if (!provider || !provider.enabled) throw new WebSearchError('unavailable');
        const url = parseTarget(provider.endpoint);
        if (url.search || url.hash) throw new WebSearchError('unavailable');
        url.searchParams.set('q', query);
        let secret = '';
        if (provider.kind === 'serpapi') {
          if (
            !this.options.credentials ||
            !policy.credentialRef ||
            policy.credentialProvider !== provider.kind
          )
            throw new WebSearchError('unavailable');
          secret = await this.options.credentials.open(
            { tenantId: actor.tenantId, provider: provider.kind, origin: url.origin },
            policy.credentialRef
          );
          url.searchParams.set('api_key', secret);
          url.searchParams.set('engine', 'google');
          url.searchParams.set('num', String(max));
        } else if (provider.kind === 'bing') {
          url.searchParams.set('format', 'rss');
        } else {
          url.searchParams.set('format', 'json');
          url.searchParams.set('no_html', '1');
          url.searchParams.set('skip_disambig', '1');
        }
        const providerPolicy = async (): Promise<ACLPolicy> => {
          const latestProvider = await this.store().provider(provider.kind);
          const latest = await current();
          if (
            !latest.providerEnabled ||
            latest.providerKind !== provider.kind ||
            latest.credentialRef !== policy.credentialRef ||
            !latestProvider?.enabled ||
            latestProvider.endpoint !== provider.endpoint
          )
            throw new WebSearchError('policy_denied', 'provider_revoked');
          return latest;
        };
        const response = await this.transport.request({
          tenantId: actor.tenantId,
          url: url.href,
          policy: providerPolicy,
          signal: active,
          purpose: 'provider',
          observation,
          limit: Infinity,
          allowTruncation: false
        });
        await response.revalidate();
        if (response.statusCode < 200 || response.statusCode >= 300)
          throw new WebSearchError('upstream_error');
        return {
          result: {
            action: 'search' as const,
            query,
            results: parseSearchResults(
              provider.kind,
              response.body,
              query,
              max,
              secret ? [secret] : []
            )
          },
          truncated: false,
          revalidate: response.revalidate
        };
      },
      signal
    );
  }
  fetch(
    actor: WebSearchActor,
    input: { url: string; maxBytes?: number },
    signal?: AbortSignal,
    constraints?: { authorizeUrl(url: string): void }
  ): Promise<FetchResponse> {
    const parsed = fetchInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new WebSearchError('invalid_request'));
    const url = parsed.data.url;
    const limit =
      parsed.data.maxBytes && parsed.data.maxBytes > 0 ? parsed.data.maxBytes : Infinity;
    return this.execute(
      actor,
      'fetch',
      url,
      async (_policy, current, active, observation) => {
        const response = await this.transport.request({
          tenantId: actor.tenantId,
          url,
          policy: current,
          signal: active,
          purpose: 'fetch',
          observation,
          limit,
          allowTruncation: true,
          redirects: true,
          ...(constraints ? { authorizeUrl: constraints.authorizeUrl } : {})
        });
        const text = new TextDecoder('utf-8').decode(response.body, { stream: response.truncated });
        const cleaned = cleanBody(text, response.contentType);
        return {
          result: {
            action: 'fetch' as const,
            result: {
              url,
              finalUrl: response.finalUrl,
              statusCode: response.statusCode,
              contentType: cleaned.contentType,
              body: cleaned.body,
              truncated: response.truncated || cleaned.truncated,
              ...(/html/i.test(response.contentType)
                ? { metadata: pageMetadata(text, response.finalUrl) }
                : {})
            }
          },
          truncated: response.truncated || cleaned.truncated,
          revalidate: response.revalidate
        };
      },
      signal
    );
  }
  private execute<T>(
    actor: WebSearchActor,
    action: 'search' | 'fetch',
    outboundText: string,
    work: (
      policy: PolicyRecord,
      current: () => Promise<PolicyRecord>,
      signal: AbortSignal,
      observation: NetworkObservation
    ) => Promise<{ result: T; truncated: boolean; revalidate(): Promise<void> }>,
    parent?: AbortSignal
  ): Promise<T> {
    // Accepted here; queue wait is part of the tenant-visible duration, accounting writes are not.
    const acceptedAt = performance.now();
    return this.run(async (signal) => {
      await this.authorize(actor, action, signal);
      const policy = await this.store().read(actor.tenantId);
      const audit = this.audit();
      const usage = this.options.usage;
      const rate = this.options.rate;
      if (!usage || !rate) throw new WebSearchError('unavailable');
      const id = newEntityId();
      const observation: NetworkObservation = { requestCount: 0, bytes: 0, sentBytes: 0 };
      let truncated = false;
      let verifyPublication: (() => Promise<void>) | undefined;
      let outcome: T | undefined;
      let failed: WebSearchError | null = null;
      try {
        for (const [subject, limit] of [
          [`websearch:${actor.subject.kind}:${actor.subject.id}`, policy.userRateLimitPerMinute],
          ['websearch:tenant', policy.tenantRateLimitPerMinute]
        ] as const) {
          const allowed = await rate
            .checkRequest({ tenantId: actor.tenantId, subject, limit, windowMs: 60000 })
            .then(
              (result) => result.allowed,
              () => {
                throw new WebSearchError('unavailable');
              }
            );
          if (!allowed) throw new WebSearchError('rate_limited');
        }
        signal.throwIfAborted();
        checkContent(outboundText);
        const current = async (): Promise<PolicyRecord> => {
          await this.authorize(actor, action, signal);
          return this.store().read(actor.tenantId);
        };
        const response = await work(policy, current, signal, observation);
        truncated = response.truncated;
        verifyPublication = response.revalidate;
        await verifyPublication();
        await this.authorize(actor, action, signal);
        outcome = response.result;
      } catch (error) {
        failed = signal.aborted
          ? signal.reason instanceof WebSearchError
            ? signal.reason
            : new WebSearchError('cancelled')
          : error instanceof WebSearchError
            ? error
            : new WebSearchError('upstream_error');
      }
      const status: WebSearchUsageStatus = failed
        ? signal.aborted || failed.code === 'cancelled' || failed.code === 'deadline_exceeded'
          ? 'cancelled'
          : observation.requestCount === 0
            ? 'refused'
            : 'failed'
        : truncated
          ? 'truncated'
          : 'succeeded';
      const errorCode = failed?.code ?? null;
      const durationMs = Math.max(0, Math.round(performance.now() - acceptedAt));
      const payload = {
        action,
        allowed: failed === null,
        reason: failed?.reason ?? '',
        status,
        errorCode,
        ...observation,
        durationMs
      };
      // Mandatory durable outcome accounting; a broken sink cannot produce a successful response.
      await usage.record({
        id,
        tenantId: actor.tenantId,
        subject: actor.subject,
        action,
        success: status === 'succeeded' || status === 'truncated',
        status,
        errorCode,
        ...observation,
        durationMs,
        at: this.now().toISOString()
      });
      await audit.record(
        this.event(actor, `websearch.${action}.${failed ? 'denied' : 'allowed'}`, payload, id)
      );
      if (failed && policy.siemWebhookUrl)
        await this.store().enqueue({ id, tenantId: actor.tenantId, payload, attempts: 0 });
      if (failed) throw failed;
      await verifyPublication?.();
      await this.authorize(actor, action, signal);
      return outcome as T;
    }, parent);
  }
  /** Durable at-least-once SIEM delivery; restart reuses outbox and revalidates the CURRENT endpoint. */
  flushNotifications(signal?: AbortSignal): Promise<void> {
    if (this.flushing) return Promise.resolve();
    return this.run(async (active) => {
      this.flushing = true;
      try {
        for (const event of await this.store().pending(16)) {
          active.throwIfAborted();
          let delivered = false;
          try {
            const record = await this.store().read(event.tenantId);
            if (!record.siemWebhookUrl) {
              delivered = true;
            } else {
              if (
                !this.options.siemAuthorization ||
                !(await this.options.siemAuthorization.authorize(
                  event.tenantId,
                  record.siemWebhookUrl,
                  active
                ))
              )
                throw new WebSearchError('policy_denied');
              const result = await this.transport.request({
                tenantId: event.tenantId,
                url: record.siemWebhookUrl,
                purpose: 'siem',
                policy: async () => {
                  const latest = await this.store().read(event.tenantId);
                  if (
                    latest.siemWebhookUrl !== record.siemWebhookUrl ||
                    !this.options.siemAuthorization ||
                    !(await this.options.siemAuthorization.authorize(
                      event.tenantId,
                      record.siemWebhookUrl,
                      active
                    ))
                  )
                    throw new WebSearchError('policy_denied');
                  return latest;
                },
                signal: active,
                limit: 65536,
                allowTruncation: true,
                method: 'POST',
                body: JSON.stringify({
                  source: 'tlaic.websearch',
                  tenant_id: event.tenantId,
                  event: 'websearch.denied',
                  event_id: event.id,
                  payload: event.payload
                })
              });
              delivered = result.statusCode >= 200 && result.statusCode < 300;
            }
          } catch {
            /* durable retry; endpoint and event payload never enter an error log */
          }
          await this.store().finish(event, delivered);
        }
      } finally {
        this.flushing = false;
      }
    }, signal);
  }
}
