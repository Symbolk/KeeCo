/**
 * OpenViking memory plugin client (P16 batch 5), ported from the legacy Go
 * `memoryworkbench/integration/openviking/client.go`: raw-JSON pass-through
 * over the plugin HTTP API with a 120s timeout and a 4MB response cap.
 */
import type { MemoryWorkbenchPlugin } from './ports.js';

const TIMEOUT_MS = 120_000;
const MAXIMUM_RESPONSE_BYTES = 4 << 20;

export class OpenVikingMemoryPlugin implements MemoryWorkbenchPlugin {
  readonly id = 'openviking';
  readonly name = 'OpenViking';
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, '');
  }

  async health(): Promise<unknown> {
    if (this.baseUrl === '') {
      throw new Error(`memory plugin ${JSON.stringify(this.id)} has no base URL`);
    }
    return this.call('GET', '/health', null);
  }

  async sessions(accountId: string, userId: string): Promise<unknown> {
    const query = new URLSearchParams({ account: accountId, user: userId });
    return this.call('GET', `/v1/openviking/sessions?${query}`, null);
  }

  async listDirectory(accountId: string, userId: string, uri: string): Promise<unknown> {
    const query = new URLSearchParams({ account: accountId, user: userId });
    if (uri.trim() !== '') {
      query.set('uri', uri.trim());
    }
    return this.call('GET', `/v1/openviking/agfs/ls?${query}`, null);
  }

  async readFile(accountId: string, userId: string, uri: string): Promise<unknown> {
    const query = new URLSearchParams({ account: accountId, user: userId, uri: uri.trim() });
    return this.call('GET', `/v1/openviking/agfs/read?${query}`, null);
  }

  async search(
    accountId: string,
    userId: string,
    mode: string,
    query: string,
    topK: number
  ): Promise<unknown> {
    const path = mode === 'recall' ? '/v1/openviking/recall' : '/v1/openviking/search';
    return this.call('POST', path, { query, top_k: topK, account: accountId, user: userId });
  }

  /** Legacy Push: create session, append the memory as a user message, then
   * commit; the session id survives mid-flow failures for reconciliation. */
  async push(accountId: string, userId: string, content: string): Promise<string> {
    const created = (await this.call('POST', '/v1/openviking/sessions', {
      account: accountId,
      user: userId
    })) as Record<string, unknown>;
    const sessionId = typeof created?.['session_id'] === 'string' ? created['session_id'] : '';
    if (sessionId.trim() === '') {
      throw new Error('openviking: invalid create session response');
    }
    const sessionPath = `/v1/openviking/sessions/${encodeURIComponent(sessionId)}`;
    await this.call('POST', `${sessionPath}/messages`, {
      role: 'user',
      content,
      account: accountId,
      user: userId
    }).catch((error: unknown) => {
      throw attachSessionId(error, sessionId);
    });
    const committed = (await this.call('POST', `${sessionPath}/commit`, {
      account: accountId,
      user: userId
    }).catch((error: unknown) => {
      throw attachSessionId(error, sessionId);
    })) as { status?: string };
    if (committed?.status !== 'completed' && committed?.status !== 'noop') {
      throw new Error(
        `openviking: commit ended with status ${JSON.stringify(committed?.status ?? '')}`
      );
    }
    return sessionId;
  }

  /** Legacy do(): 2xx + valid JSON, bounded at 4MB. */
  private async call(method: string, path: string, body: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method,
        headers: body === null ? {} : { 'Content-Type': 'application/json' },
        body: body === null ? null : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
    } catch (error) {
      throw new Error(
        `openviking: request ${path}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      );
    }
    const raw = Buffer.from(await response.arrayBuffer()).subarray(0, MAXIMUM_RESPONSE_BYTES);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`openviking: ${path} returned ${response.status}`);
    }
    const text = raw.toString('utf8');
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`openviking: ${path} returned invalid JSON`);
    }
  }
}

/** Legacy Push returns the session id alongside mid-flow errors; the
 * service records it on the attempt for reconciliation. */
export class OpenVikingPushError extends Error {
  constructor(
    message: string,
    readonly sessionId: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'OpenVikingPushError';
  }
}

/** The legacy client returns the session id alongside mid-flow errors. */
function attachSessionId(error: unknown, sessionId: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new OpenVikingPushError(message, sessionId, { cause: error });
}

/** Legacy unavailablePlugin: a configured but unregistered plugin id fails
 * every call with a bounded "not registered" error. */
export class UnavailableMemoryPlugin implements MemoryWorkbenchPlugin {
  readonly name: string;

  constructor(
    readonly id: string,
    readonly baseUrl: string
  ) {
    this.name = id;
  }

  private unregistered(): Error {
    return new Error(`memory plugin ${JSON.stringify(this.id)} is not registered`);
  }

  async health(): Promise<unknown> {
    throw this.unregistered();
  }
  async sessions(): Promise<unknown> {
    throw this.unregistered();
  }
  async listDirectory(): Promise<unknown> {
    throw this.unregistered();
  }
  async readFile(): Promise<unknown> {
    throw this.unregistered();
  }
  async search(): Promise<unknown> {
    throw this.unregistered();
  }
  async push(): Promise<string> {
    throw this.unregistered();
  }
}
