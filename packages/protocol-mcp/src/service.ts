import { randomUUID } from 'node:crypto';
import {
  Client,
  StreamableHTTPClientTransport,
  isInputRequiredResult,
  withInputRequired,
  type Transport,
  type InputResponses
} from '@modelcontextprotocol/client';
import { CallToolResultSchema, ElicitResultSchema } from '@modelcontextprotocol/core';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv';
import type { McpIntent, McpIntentStore } from './store.js';
import { McpPinnedHttp, McpStdioTransport } from './transport.js';
import {
  DEFAULT_MCP_LIMITS,
  McpBoundaryError,
  capabilityId,
  checkedJson,
  digest,
  redact,
  scopeOf,
  type ApprovedMcpConnection,
  type InvocationContext,
  type Json,
  type McpAuthority,
  type McpCredentials,
  type McpInputDecisionPort,
  type McpLimits,
  type McpOperation,
  type McpProcessHost,
  type McpTool
} from './types.js';

export interface McpRuntimeDeps {
  readonly authority: McpAuthority;
  readonly credentials: McpCredentials;
  readonly store: McpIntentStore;
  readonly host?: McpProcessHost;
  readonly decisions?: McpInputDecisionPort;
  readonly limits?: Partial<McpLimits>;
}
export interface McpCall {
  readonly invocation: InvocationContext;
  readonly connectionId: string;
  readonly toolName: string;
  readonly arguments: Record<string, unknown>;
  readonly signal?: AbortSignal;
  /** A synchronous notification consumer; throwing or exceeding the cap fails the call closed. */
  readonly onProgress?: (progress: Json) => void;
  /**
   * Observed-catalog notification (R08.6): invoked once per call with the
   * server's freshly listed catalog BEFORE the tool lookup, so the
   * projection authority (InstalledMcpOwner) reconciles the served tool set
   * from what the server actually exposes right now. May be async; awaited
   * before dispatch. An implementation that cannot record its projection
   * throws — the call fails closed rather than executing against a catalog
   * it refused to acknowledge.
   */
  readonly onCatalog?: (tools: readonly McpTool[]) => void | Promise<void>;
}
export interface McpCallOutcome {
  readonly replay: boolean;
  readonly record: McpIntent;
}
interface Session {
  readonly client: Client;
  readonly secrets: Set<string>;
  close(): Promise<void>;
}
/** A bounded admission gate. Queued operations are rejected on close, active operations drained. */
class Gate {
  private active = 0;
  private closed = false;
  private readonly waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];
  constructor(
    private readonly maxActive: number,
    private readonly maxQueued: number
  ) {}
  async enter(signal: AbortSignal) {
    if (signal.aborted) throw new McpBoundaryError('canceled');
    if (this.closed) throw new McpBoundaryError('closed');
    if (this.active < this.maxActive) {
      this.active++;
      return;
    }
    if (this.waiting.length >= this.maxQueued) throw new McpBoundaryError('queue_limit');
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        const index = this.waiting.indexOf(waiter);
        if (index >= 0) this.waiting.splice(index, 1);
        waiter.reject(new McpBoundaryError('canceled'));
      };
      const waiter = {
        resolve: () => {
          signal.removeEventListener('abort', abort);
          resolve();
        },
        reject: (error: Error) => {
          signal.removeEventListener('abort', abort);
          reject(error);
        }
      };
      this.waiting.push(waiter);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }
  leave() {
    const waiter = this.waiting.shift();
    if (waiter) waiter.resolve();
    else this.active--;
  }
  close() {
    this.closed = true;
    for (const waiter of this.waiting.splice(0)) waiter.reject(new McpBoundaryError('closed'));
  }
}
async function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void operation.catch(() => undefined);
    throw new McpBoundaryError('canceled');
  }
  let listener: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    listener = () => reject(new McpBoundaryError('canceled'));
    signal.addEventListener('abort', listener, { once: true });
  });
  try {
    return await Promise.race([operation, aborted]);
  } finally {
    signal.removeEventListener('abort', listener);
  }
}
export class McpClientRuntime {
  private readonly limits: McpLimits;
  private readonly gate: Gate;
  private readonly stop = new AbortController();
  private readonly active = new Set<Promise<unknown>>();
  private readonly sessions = new Set<Session>();
  private readonly lateOwned = new Set<Promise<void>>();
  private readonly validators = new AjvJsonSchemaValidator();
  private closing: Promise<void> | undefined;
  private cleanupFailed = false;
  constructor(private readonly deps: McpRuntimeDeps) {
    this.limits = { ...DEFAULT_MCP_LIMITS, ...deps.limits };
    for (const value of Object.values(this.limits))
      if (!Number.isSafeInteger(value) || value < 1 || value > 10_000_000)
        throw new McpBoundaryError('invalid_limits');
    this.gate = new Gate(
      Math.min(this.limits.maxActive, this.limits.maxConnections),
      this.limits.maxQueued
    );
  }
  private track<T>(
    work: (signal: AbortSignal) => Promise<T>,
    callerSignal?: AbortSignal
  ): Promise<T> {
    if (this.stop.signal.aborted) return Promise.reject(new McpBoundaryError('closed'));
    const signal = AbortSignal.any([
      this.stop.signal,
      ...(callerSignal ? [callerSignal] : []),
      AbortSignal.timeout(this.limits.timeoutMs)
    ]);
    const promise = (async () => {
      await this.gate.enter(signal);
      try {
        return await work(signal);
      } finally {
        this.gate.leave();
      }
    })();
    this.active.add(promise);
    void promise.finally(() => this.active.delete(promise)).catch(() => undefined);
    return promise;
  }
  private async confirmCleanup<T>(operation: Promise<T>): Promise<T> {
    try {
      return await abortable(operation, AbortSignal.timeout(this.limits.closeTimeoutMs));
    } catch {
      this.cleanupFailed = true;
      throw new McpBoundaryError('cleanup_unconfirmed');
    }
  }
  private async approve(
    invocation: InvocationContext,
    connectionId: string,
    operation: McpOperation,
    toolName?: string,
    expected?: ApprovedMcpConnection,
    signal: AbortSignal = this.stop.signal
  ) {
    if (
      !invocation.runId ||
      !invocation.callId ||
      !invocation.attemptId ||
      !Number.isSafeInteger(invocation.generation) ||
      invocation.generation < 1 ||
      scopeOf(invocation).some((part) => !part)
    )
      throw new McpBoundaryError('invalid_invocation');
    if (signal.aborted) throw new McpBoundaryError('canceled');
    let approved: ApprovedMcpConnection | null;
    try {
      approved = await abortable(
        this.deps.authority.authorize({
          signal,
          invocation,
          connectionId,
          operation,
          ...(toolName === undefined ? {} : { toolName })
        }),
        signal
      );
    } catch (error) {
      if (error instanceof McpBoundaryError) throw error;
      throw new McpBoundaryError('authority_unavailable');
    }
    if (
      !approved ||
      approved.id !== connectionId ||
      !approved.revision ||
      invocation.tool?.plugin?.installationId !== approved.installationId
    )
      throw new McpBoundaryError('not_authorized');
    if (approved.profile !== undefined && !['2026-07-28', '2025-11-25'].includes(approved.profile))
      throw new McpBoundaryError('unsupported_profile');
    if (expected && digest(expected) !== digest(approved))
      throw new McpBoundaryError('connection_changed');
    return structuredClone(approved);
  }
  private async open(
    invocation: InvocationContext,
    approved: ApprovedMcpConnection,
    operation: McpOperation,
    signal: AbortSignal,
    toolName?: string,
    intentId?: string
  ): Promise<Session> {
    const secrets = new Set<string>();
    let environment: Readonly<Record<string, string>> = {};
    // The per-request refresh runs inside the pinned fetch, so the SDK only sees a
    // failed connect; remember the boundary cause so the refusal names it precisely.
    let refreshFailure: McpBoundaryError | undefined;
    const refresh = async () => {
      try {
        return await refreshLease();
      } catch (error) {
        refreshFailure = error instanceof McpBoundaryError ? error : undefined;
        throw error;
      }
    };
    const refreshLease = async () => {
      await this.approve(invocation, approved.id, operation, toolName, approved, signal);
      let lease;
      try {
        lease = await abortable(
          this.deps.credentials.resolve({ invocation, connection: approved, signal }),
          signal
        );
      } catch {
        throw new McpBoundaryError('credentials_unavailable');
      }
      checkedJson(
        {
          headers: lease.headers,
          environment: lease.environment ?? {},
          sensitiveValues: lease.sensitiveValues
        },
        this.limits.maxFrameBytes
      );
      if (approved.oauth && (!lease.oauth || digest(lease.oauth) !== digest(approved.oauth)))
        throw new McpBoundaryError('oauth_binding_mismatch');
      for (const secret of [
        ...lease.sensitiveValues,
        ...Object.values(lease.headers),
        ...Object.values(lease.environment ?? {})
      ])
        if (secret) secrets.add(secret);
      if (secrets.size > 64) throw new McpBoundaryError('credential_rotation_limit');
      for (const name of Object.keys(lease.headers))
        if (!['authorization', 'x-api-key'].includes(name.toLowerCase()))
          throw new McpBoundaryError('credential_header_forbidden');
      environment = lease.environment ?? {};
      return lease.headers;
    };
    await this.approve(invocation, approved.id, 'connect', toolName, approved, signal);
    const profile = approved.profile ?? '2026-07-28';
    const client = new Client(
      { name: 'keeco', version: '0.1.0' },
      {
        supportedProtocolVersions: [profile],
        versionNegotiation: {
          mode: profile === '2026-07-28' ? { pin: profile } : 'legacy',
          probe: { maxRetries: 0, timeoutMs: this.limits.timeoutMs }
        },
        inputRequired: { autoFulfill: false, maxRounds: this.limits.maxInputRounds },
        capabilities: this.deps.decisions ? { elicitation: { form: {} } } : {},
        enforceStrictCapabilities: true,
        listMaxPages: this.limits.maxPages
      }
    );
    let legacyInputs = 0;
    if (this.deps.decisions)
      client.setRequestHandler('elicitation/create', async (request) => {
        if (
          !intentId ||
          signal.aborted ||
          request.params.mode === 'url' ||
          ++legacyInputs > this.limits.maxInputRequests
        )
          return { action: 'decline' };
        await this.approve(invocation, approved.id, 'input', toolName, approved, signal);
        const nonce = randomUUID();
        const decision = await abortable(
          this.deps.decisions!.decide({
            invocation,
            connectionId: approved.id,
            intentId,
            round: legacyInputs - 1,
            nonce,
            request: checkedJson(request, this.limits.maxFrameBytes),
            signal
          }),
          signal
        );
        if (signal.aborted || decision.nonce !== nonce)
          throw new McpBoundaryError('stale_input_decision');
        await this.approve(invocation, approved.id, 'input', toolName, approved, signal);
        const schema: Record<string, unknown> = request.params.requestedSchema;
        if (
          decision.action === 'accept' &&
          (!decision.content || !this.validators.getValidator(schema)(decision.content).valid)
        )
          throw new McpBoundaryError('invalid_input_decision');
        return ElicitResultSchema.parse({
          action: decision.action,
          ...(decision.action === 'accept' ? { content: decision.content } : {})
        });
      });
    let transport: Transport;
    let http: McpPinnedHttp | undefined;
    if (approved.transport.kind === 'stdio') {
      if (!this.deps.host) throw new McpBoundaryError('isolated_host_missing');
      await refresh();
      const opening = this.deps.host.open({
        invocation,
        connection: approved,
        environment,
        signal
      });
      let owned;
      try {
        owned = await abortable(opening, signal);
      } catch (error) {
        // A late host may still return an owned child. Keep cleanup attached even
        // after the caller times out; never turn a canceled open into an orphan.
        const cleanup = opening.then(
          async (child) => {
            await child.close();
            await child.exited;
          },
          () => undefined
        );
        this.lateOwned.add(cleanup);
        void cleanup.then(
          () => this.lateOwned.delete(cleanup),
          () => {
            this.cleanupFailed = true;
            this.lateOwned.delete(cleanup);
          }
        );
        throw error;
      }
      transport = new McpStdioTransport(owned, this.limits.maxFrameBytes);
    } else {
      http = new McpPinnedHttp(approved.transport, this.limits, refresh, signal);
      transport = new StreamableHTTPClientTransport(new URL(approved.transport.url), {
        fetch: http.fetch,
        protocolVersion: profile,
        onInsufficientScope: 'throw',
        reconnectionOptions: {
          maxRetries: 0,
          maxReconnectionDelay: 1,
          initialReconnectionDelay: 1,
          reconnectionDelayGrowFactor: 1
        }
      });
    }
    const underlyingSend = transport.send.bind(transport);
    transport.send = async (message, options) => {
      // Cancellation only reduces this already-owned session's work. Requiring
      // an un-aborted admission signal here would suppress the SDK notification.
      if ('method' in message && message.method === 'notifications/cancelled') {
        await underlyingSend(message, options);
        return;
      }
      await this.approve(invocation, approved.id, operation, toolName, approved, signal);
      if (intentId && 'method' in message && message.method === 'tools/call' && 'id' in message)
        await this.deps.store.noteRequest(intentId, message.id);
      await underlyingSend(message, options);
    };
    let closing: Promise<void> | undefined;
    const session: Session = {
      client,
      secrets,
      close: () =>
        (closing ??= this.confirmCleanup(
          (async () => {
            // Close network first to release hanging bodies; SDK then rejects pending requests.
            const results = await Promise.allSettled([
              http?.close(),
              client.close(),
              transport.close()
            ]);
            this.sessions.delete(session);
            if (results.some((result) => result.status === 'rejected')) {
              this.cleanupFailed = true;
              throw new McpBoundaryError('cleanup_failed');
            }
          })()
        ))
    };
    this.sessions.add(session);
    try {
      await client.connect(transport, { signal, timeout: this.limits.timeoutMs });
      if (
        client.getNegotiatedProtocolVersion() !== profile ||
        client.getProtocolEra() !== (profile === '2026-07-28' ? 'modern' : 'legacy')
      )
        throw new McpBoundaryError('version_mismatch');
      return session;
    } catch {
      await session.close();
      // A refused lease/authorization inside the pinned fetch is the real cause, not "connect".
      throw refreshFailure ?? new McpBoundaryError('connect_failed');
    }
  }
  private async tools(
    session: Session,
    approved: ApprovedMcpConnection,
    invocation: InvocationContext,
    signal: AbortSignal
  ): Promise<McpTool[]> {
    const all: McpTool[] = [];
    const cursors = new Set<string>();
    const names = new Set<string>();
    let cursor = '';
    for (let page = 0; page < this.limits.maxPages; page++) {
      await this.approve(invocation, approved.id, 'list', undefined, approved, signal);
      const result = await session.client.listTools(
        { cursor },
        { signal, timeout: this.limits.timeoutMs }
      );
      const catalog = checkedJson(result, this.limits.maxResultBytes);
      if (digest(catalog) !== digest(redact(catalog, [...session.secrets])))
        throw new McpBoundaryError('credential_in_catalog');
      for (const tool of result.tools) {
        if (names.has(tool.name)) throw new McpBoundaryError('duplicate_tool');
        names.add(tool.name);
        all.push({
          name: tool.name,
          capabilityId: capabilityId(approved.id, tool.name),
          description: tool.description ?? '',
          inputSchema: tool.inputSchema,
          ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {})
        });
        if (all.length > this.limits.maxTools) throw new McpBoundaryError('tool_limit');
      }
      if (!result.nextCursor) return all;
      if (cursors.has(result.nextCursor)) throw new McpBoundaryError('pagination_cycle');
      cursors.add(result.nextCursor);
      cursor = result.nextCursor;
    }
    throw new McpBoundaryError('page_limit');
  }
  listTools(
    invocation: InvocationContext,
    connectionId: string,
    callerSignal?: AbortSignal
  ): Promise<McpTool[]> {
    return this.track(async (signal) => {
      const approved = await this.approve(
        invocation,
        connectionId,
        'list',
        undefined,
        undefined,
        signal
      );
      const session = await this.open(invocation, approved, 'list', signal);
      try {
        return await this.tools(session, approved, invocation, signal);
      } finally {
        await session.close();
      }
    }, callerSignal);
  }
  call(input: McpCall): Promise<McpCallOutcome> {
    return this.track((signal) => this.execute(input, signal), input.signal);
  }
  private async execute(input: McpCall, signal: AbortSignal): Promise<McpCallOutcome> {
    const invocation = structuredClone(input.invocation);
    const approved = await this.approve(
      invocation,
      input.connectionId,
      'call',
      input.toolName,
      undefined,
      signal
    );
    const args = checkedJson(input.arguments, this.limits.maxFrameBytes);
    const identity = digest([
      scopeOf(invocation),
      approved.id,
      invocation.runId,
      invocation.callId,
      invocation.attemptId,
      invocation.generation
    ]);
    const admitted = await this.deps.store.admit({
      identity,
      scope: scopeOf(invocation),
      connectionId: approved.id,
      connectionRevision: approved.revision,
      runId: invocation.runId,
      callId: invocation.callId,
      attemptId: invocation.attemptId,
      generation: invocation.generation,
      requestDigest: digest([approved, invocation.bindingDigest, input.toolName, args]),
      createdAt: new Date().toISOString()
    });
    if (admitted.outcome === 'conflict') throw new McpBoundaryError('intent_conflict');
    if (!(await this.deps.store.claim(admitted.record.id))) {
      await this.approve(invocation, approved.id, 'recover', input.toolName, approved, signal);
      const record = await this.deps.store.get(identity);
      if (!record) throw new McpBoundaryError('intent_missing');
      // A previous process may have died after marking sent; report uncertainty, never re-send.
      return {
        replay: true,
        record: ['sent', 'input-required'].includes(record.state)
          ? { ...record, state: 'unknown', failure: 'unobserved_attempt' }
          : record
      };
    }
    let session: Session | undefined;
    let toolSent = false;
    let record = admitted.record;
    try {
      session = await this.open(invocation, approved, 'call', signal, input.toolName, record.id);
      const tools = await this.tools(session, approved, invocation, signal);
      // R08.6: the freshly observed catalog feeds the projection authority
      // before the tool lookup — a schema change or server-side withdrawal
      // reconciles the served tool set from THIS observation, never from the
      // prepare-time snapshot alone.
      if (input.onCatalog) await input.onCatalog(tools);
      const tool = tools.find((candidate) => candidate.name === input.toolName);
      if (!tool) throw new McpBoundaryError('tool_missing');
      if (!this.validators.getValidator(tool.inputSchema)(args).valid)
        throw new McpBoundaryError('invalid_arguments');
      let responses: InputResponses | undefined;
      let requestState: string | undefined;
      let progressCount = 0;
      let progressFailed = false;
      const progressAbort = new AbortController();
      const requestSignal = AbortSignal.any([signal, progressAbort.signal]);

      for (let round = 0; ; round++) {
        if (signal.aborted) throw new McpBoundaryError('canceled');
        await this.approve(invocation, approved.id, 'call', input.toolName, approved, signal);
        toolSent = true;
        const result = await session.client.request(
          {
            method: 'tools/call',
            params: {
              name: tool.name,
              arguments: args,
              ...(responses ? { inputResponses: responses } : {}),
              ...(requestState === undefined ? {} : { requestState })
            }
          },
          withInputRequired(CallToolResultSchema),
          {
            signal: requestSignal,
            timeout: this.limits.timeoutMs,
            allowInputRequired: true,
            onprogress: (progress) => {
              if (++progressCount > this.limits.maxProgress) {
                progressFailed = true;
                progressAbort.abort();
                void session?.close().catch(() => undefined);
                return;
              }
              try {
                input.onProgress?.(
                  redact(checkedJson(progress, this.limits.maxFrameBytes), [...session!.secrets])
                );
              } catch {
                progressFailed = true;
                progressAbort.abort();
                void session?.close().catch(() => undefined);
              }
            }
          }
        );
        if (progressFailed) throw new McpBoundaryError('progress_consumer_failed');
        if (signal.aborted) throw new McpBoundaryError('canceled');
        checkedJson(result, this.limits.maxResultBytes);
        await this.approve(invocation, approved.id, 'call', input.toolName, approved, signal);
        if (!isInputRequiredResult(result)) {
          if (
            tool.outputSchema &&
            !result.isError &&
            (result.structuredContent === undefined ||
              !this.validators.getValidator(tool.outputSchema)(result.structuredContent).valid)
          )
            throw new McpBoundaryError('invalid_output');
          record = await this.deps.store.update(record.id, {
            state: result.isError ? 'tool-error' : 'succeeded',
            result: redact(checkedJson(result, this.limits.maxResultBytes), [...session.secrets]),
            failure: null
          });
          return { replay: false, record };
        }
        if (round >= this.limits.maxInputRounds) throw new McpBoundaryError('input_round_limit');
        await this.deps.store.update(record.id, { state: 'input-required' });
        const entries = Object.entries(result.inputRequests ?? {});
        if (entries.length > this.limits.maxInputRequests)
          throw new McpBoundaryError('input_request_limit');
        responses = {};
        for (const [key, request] of entries) {
          if (request.method !== 'elicitation/create' || request.params.mode === 'url')
            throw new McpBoundaryError('input_capability_unavailable');
          await this.approve(invocation, approved.id, 'input', input.toolName, approved, signal);
          const nonce = randomUUID();
          const decision = this.deps.decisions
            ? await abortable(
                this.deps.decisions.decide({
                  invocation,
                  connectionId: approved.id,
                  intentId: record.id,
                  round,
                  nonce,
                  request: checkedJson(request, this.limits.maxFrameBytes),
                  signal
                }),
                signal
              )
            : { nonce, action: 'decline' as const };
          if (signal.aborted || decision.nonce !== nonce)
            throw new McpBoundaryError('stale_input_decision');
          await this.approve(invocation, approved.id, 'input', input.toolName, approved, signal);
          const decisionSchema: Record<string, unknown> = request.params.requestedSchema;
          if (decision.action === 'accept') {
            if (
              !decision.content ||
              typeof decision.content !== 'object' ||
              Array.isArray(decision.content) ||
              !this.validators.getValidator(decisionSchema)(decision.content).valid
            )
              throw new McpBoundaryError('invalid_input_decision');
            // SDK validates the elicitation result shape at the public request seam.
            responses[key] = ElicitResultSchema.parse({
              action: 'accept',
              content: decision.content
            });
          } else responses[key] = { action: decision.action };
        }
        requestState = result.requestState;
        if (!(await this.deps.store.claimRound(record.id, round)))
          throw new McpBoundaryError('input_claim_lost');
      }
    } catch (error) {
      record = await this.deps.store.update(record.id, {
        state: toolSent ? 'unknown' : 'refused',
        failure: error instanceof McpBoundaryError ? error.code : 'protocol_failure',
        cancelRequested: signal.aborted,
        result: null
      });
      return { replay: false, record };
    } finally {
      await session?.close();
    }
  }
  close(): Promise<void> {
    return (this.closing ??= this.confirmCleanup(
      (async () => {
        this.gate.close();
        this.stop.abort();
        const cleanup = await Promise.allSettled(
          [...this.sessions].map((session) => session.close())
        );
        await Promise.allSettled([...this.active]);
        const owned = await Promise.allSettled([...this.lateOwned]);
        if (owned.some((result) => result.status === 'rejected')) this.cleanupFailed = true;
        if (this.cleanupFailed || cleanup.some((result) => result.status === 'rejected'))
          throw new McpBoundaryError('cleanup_failed');
      })()
    ));
  }
}

// ------------------------------------------------- capability statement

/** Feature families of the MCP wire surface a client may or may not bridge. */
export type McpFeatureName = 'tools' | 'resources' | 'prompts';

/** One feature's support/refusal as a structured fact. */
export interface McpFeatureSupport {
  readonly feature: McpFeatureName;
  readonly support: 'supported' | 'unsupported';
  readonly reason: string;
}

/**
 * Structured runtime capability statement (R08.6). The authority for what
 * this process serves is the set of protocol operations McpClientRuntime
 * actually implements — the statement DERIVES from that surface, so a
 * feature is declared supported only when its operation family exists in
 * code, and every unsupported feature carries its refusal reason instead of
 * appearing as a bare constant.
 */
export interface McpRuntimeCapabilityStatement {
  /** Protocol operations this runtime performs over the wire. */
  readonly operations: readonly ('tools/list' | 'tools/call')[];
  readonly features: readonly McpFeatureSupport[];
}

/**
 * Derive the capability statement from a runtime's implemented surface.
 * Defaults to the McpClientRuntime class itself; tests may pass a narrowed
 * view to assert the derivation stays truthful.
 */
export function mcpRuntimeCapabilityStatement(
  runtime: Pick<Partial<McpClientRuntime>, 'listTools' | 'call'> = McpClientRuntime.prototype
): McpRuntimeCapabilityStatement {
  const operations = [
    ...(typeof runtime.listTools === 'function' ? (['tools/list'] as const) : []),
    ...(typeof runtime.call === 'function' ? (['tools/call'] as const) : [])
  ] as ('tools/list' | 'tools/call')[];
  const toolsSupported = operations.includes('tools/list') && operations.includes('tools/call');
  return {
    operations,
    features: [
      {
        feature: 'tools',
        support: toolsSupported ? 'supported' : 'unsupported',
        reason: toolsSupported
          ? 'this runtime implements tools/list and tools/call over the approved transport'
          : 'the tools operation family is not implemented by this runtime surface'
      },
      {
        feature: 'resources',
        support: 'unsupported',
        reason:
          'the installed MCP runtime serves tools only; resources are not bridged and are not advertised as tools'
      },
      {
        feature: 'prompts',
        support: 'unsupported',
        reason:
          'the installed MCP runtime serves tools only; prompts are not bridged and are not advertised as tools'
      }
    ]
  };
}
