import { spawnProtocolProcess } from '@keeco/agent-runtime';
import { object, type RpcObject } from './rpc.js';

export interface ClaudeProcessInput {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  input?: string;
  onMessage?: (message: RpcObject) => Promise<void>;
}
export type ClaudeProcessRunner = (
  input: ClaudeProcessInput
) => Promise<{ code: number | null; stdout: string }>;

/** Public print-mode JSONL only. No private SDK control messages or transcript reads. */
export const runClaudeProcess: ClaudeProcessRunner = async (input) => {
  input.signal.throwIfAborted();
  const owned = spawnProtocolProcess(input);
  const child = owned.child;
  let failure: Error | undefined;
  let bytes = 0;
  let events = 0;
  let buffer = '';
  let stdout = '';
  let pending = Promise.resolve();
  let resolveExit: ((code: number | null) => void) | undefined;
  let cleanup: ReturnType<typeof owned.close> | undefined;
  const close = () => (cleanup ??= owned.close());
  const confirmClosed = async () => {
    const result = await close();
    if (!result.released)
      throw Object.assign(new Error('external_agent_cleanup_unconfirmed'), {
        code: 'EXTERNAL_UNKNOWN'
      });
  };
  const fail = (error: Error) => {
    failure ??= error;
    void close().catch(() => {});
    resolveExit?.(null);
  };
  const aborted = () => fail(new Error('external_agent_stopped'));
  input.signal.addEventListener('abort', aborted, { once: true });
  const parse = (line: string) => {
    if (!line.trim()) return;
    if (++events > 4096) throw new Error('external_agent_output_limit');
    const message = object(JSON.parse(line));
    if (!message.type) throw new Error('external_agent_invalid_message');
    pending = pending.then(async () => {
      if (!failure) await input.onMessage?.(message);
    });
    void pending.catch((error: unknown) =>
      fail(error instanceof Error ? error : new Error('external_agent_message_failed'))
    );
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    if (failure) return;
    try {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 8 * 1024 * 1024) throw new Error('external_agent_output_limit');
      if (!input.onMessage) {
        stdout += chunk;
        return;
      }
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        if (Buffer.byteLength(buffer.slice(0, newline)) > 2 * 1024 * 1024)
          throw new Error('external_agent_output_limit');
        parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (Buffer.byteLength(buffer) > 2 * 1024 * 1024)
        throw new Error('external_agent_output_limit');
    } catch {
      fail(new Error('external_agent_invalid_output'));
    }
  });
  // Credentials and provider diagnostics must not leak into tool results/logs.
  child.stderr.resume();
  child.stdin.on('error', () => fail(new Error('external_agent_input_failed')));
  const exited = new Promise<number | null>((resolve) => {
    resolveExit = resolve;
    child.once('error', () => fail(new Error('external_agent_launch_failed')));
    child.once('close', (code) => resolve(code));
  });
  try {
    if (input.signal.aborted) aborted();
    child.stdin.end(input.input ?? '');
    const code = await exited;
    if (input.onMessage && buffer.trim() && !failure) {
      try {
        parse(buffer);
      } catch {
        fail(new Error('external_agent_invalid_output'));
      }
    }
    await pending;
    if (failure) throw failure;
    input.signal.throwIfAborted();
    return { code, stdout };
  } finally {
    input.signal.removeEventListener('abort', aborted);
    await confirmClosed();
  }
};
