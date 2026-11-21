import { userInfo } from 'node:os';
import WebSocket from 'ws';
import { spawnProtocolProcess } from '@keeco/agent-runtime';
import { NativeAcpLibrary } from './native-acp-library.js';
import { discoverNativeAcp } from './native-acp-config.js';
import { record } from './desktop-rpc.js';
import { NativeHistoryCollector, nativeMessageText } from './native-history.js';
import type { DesktopAgentConnectionConfig } from './desktop-connection.js';

/** DSH ACP resumes without replay. Its native Web API exposes the history
 * snapshot; use an owned loopback process and its freshly issued launch token. */
export class DeepSeekNativeLibrary {
  private readonly catalog: NativeAcpLibrary;
  private readonly abort = new AbortController();
  private readonly pending = new Set<Promise<unknown>>();
  constructor(private readonly configured?: DesktopAgentConnectionConfig | null) {
    this.catalog = new NativeAcpLibrary('deepseek-harness', undefined, configured);
  }
  read() {
    return this.catalog.read();
  }
  async close() {
    this.abort.abort();
    await this.catalog.close();
    await Promise.allSettled(this.pending);
  }
  history(ref: string) {
    const job = this.load(ref);
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job)).catch(() => {});
    return job;
  }
  private async load(ref: string) {
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(60_000)]);
    signal.throwIfAborted();
    if (!(await this.read()).sessions.some((row) => row.externalRef === ref))
      throw new Error('native_session_not_found');
    const home = userInfo().homedir;
    const config =
      this.configured === undefined
        ? (await discoverNativeAcp('deepseek-harness', home, process.env.PATH ?? '')).config
        : this.configured;
    if (!config?.nativeAcp) throw new Error('native_catalog_unavailable');
    const args = [...config.nativeAcp.args];
    const profile = args.indexOf('--profile');
    if (profile < 0 || args[profile + 1] !== 'acp')
      throw new Error('native_history_profile_unsupported');
    args[profile + 1] = 'web';
    args.push('--host', '127.0.0.1', '--port', '0', '--no-open');
    const owner = spawnProtocolProcess({
      command: config.executable,
      args,
      cwd: home,
      env: { HOME: home, PATH: process.env.PATH, ...config.nativeAcp.environment }
    });
    let socket: WebSocket | undefined;
    try {
      const url = await new Promise<URL>((resolve, reject) => {
        let output = '';
        const stop = () => {
          cleanup();
          reject(new Error('native_history_startup_failed'));
        };
        const accept = (chunk: Buffer) => {
          output = (output + chunk.toString()).slice(-16_384);
          const match = output.match(
            /dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/
          );
          if (match) {
            cleanup();
            resolve(new URL(match[1]!));
          }
        };
        const cleanup = () => {
          signal.removeEventListener('abort', stop);
          owner.child.removeListener('close', stop);
          owner.child.removeListener('error', stop);
          owner.child.stdout.removeListener('data', accept);
          owner.child.stderr.removeListener('data', accept);
          owner.child.stdout.resume();
          owner.child.stderr.resume();
        };
        signal.addEventListener('abort', stop, { once: true });
        owner.child.once('close', stop);
        owner.child.once('error', stop);
        owner.child.stdout.on('data', accept);
        owner.child.stderr.on('data', accept);
        if (signal.aborted) stop();
      });
      url.pathname = '/connect';
      const auth = await fetch(url, { redirect: 'manual', signal });
      if (auth.status !== 302) throw new Error('native_history_connection_rejected');
      const cookie = auth.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .join('; ');
      await auth.body?.cancel();
      if (!cookie) throw new Error('native_history_connection_rejected');
      socket = new WebSocket(`ws://${url.host}/api/remote.mux`, {
        headers: { Cookie: cookie },
        maxPayload: 16 * 1024 * 1024,
        handshakeTimeout: 10_000
      });
      const ws = socket;
      const snapshot = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const stop = () => {
          cleanup();
          reject(new Error('native_history_read_failed'));
        };
        const cleanup = () => {
          signal.removeEventListener('abort', stop);
        };
        signal.addEventListener('abort', stop, { once: true });
        ws.on('error', stop);
        ws.on('close', stop);
        ws.on('open', () =>
          ws.send(
            JSON.stringify({
              type: 'open',
              streamId: 'history',
              endpoint: 'session/follow',
              payload: {
                args: {
                  request: { address: { kind: 'session', sessionId: ref }, maxMessages: 500 }
                }
              }
            })
          )
        );
        ws.on('message', (data) => {
          try {
            const frame = record(JSON.parse(data.toString()));
            const value = record(frame.value);
            if (frame.streamId !== 'history') return;
            if (frame.type !== 'item' || value.type !== 'snapshot') {
              stop();
              return;
            }
            cleanup();
            resolve(value);
          } catch {
            stop();
          }
        });
        if (signal.aborted) stop();
      });
      if (!Array.isArray(snapshot.records) || record(snapshot.header).id !== ref)
        throw new Error('native_history_invalid_response');
      const history = new NativeHistoryCollector();
      const seen = new Set<string>();
      for (const raw of snapshot.records) {
        const event = record(record(raw).event);
        const data = record(event.data);
        const message = event.type === 'user/message' ? data : record(data.message);
        if (!['user/message', 'assistant/message'].includes(String(event.type))) continue;
        if (event.type === 'user/message' && record(message.source).kind !== 'user') continue;
        if (typeof message.id !== 'string' || seen.has(message.id)) continue;
        seen.add(message.id);
        history.add(
          event.type === 'user/message' ? 'input' : 'agent',
          nativeMessageText(message.content)
        );
      }
      return history.result(snapshot.hasMore === true);
    } finally {
      socket?.terminate();
      await owner.close().then((result) => {
        if (!result.released) throw new Error('external_agent_cleanup_unconfirmed');
      });
    }
  }
}
