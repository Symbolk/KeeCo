import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type { AsrEvent, AsrStreamClient } from '../types.js';
import { AsrEventQueue, AsrProviderError } from './queue.js';

/**
 * Aliyun DashScope duplex ASR adapter (P15 batch 4), ported from the legacy
 * Go `asr/integration/outbound/aliyun_dashscope.go`. The duplex protocol
 * requires audio settings in payload.parameters and a task-started
 * acknowledgement before binary audio can be sent. Results use sentence_end,
 * not end_time (which may be null), to distinguish final sentences.
 */

const DASHSCOPE_INFERENCE_URL = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference';
const DASHSCOPE_MODEL = 'paraformer-realtime-v2';
const DIAL_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 15_000;
const READ_IDLE_MS = 5 * 60_000;
const MAX_MESSAGE_BYTES = 1 << 20;

interface DashScopeMessage {
  header?: {
    task_id?: string;
    event?: string;
    error_code?: string;
    error_message?: string;
  };
  payload?: {
    usage?: { duration?: unknown } | null;
    output?: {
      sentence?: { text?: string; sentence_end?: boolean; heartbeat?: boolean };
    };
  };
}

function dashScopeFailure(message: DashScopeMessage): AsrProviderError {
  return new AsrProviderError(
    'aliyun_dashscope',
    `${message.header?.error_code ?? ''}: ${message.header?.error_message ?? ''}`
  );
}

/** Legacy parseDashScopeMessage. */
export function parseDashScopeMessage(data: string): AsrEvent[] {
  let message: DashScopeMessage;
  try {
    message = JSON.parse(data) as DashScopeMessage;
  } catch (cause) {
    return [{ kind: 'error', cause }];
  }
  switch (message.header?.event) {
    case 'task-started':
      return [];
    case 'task-finished':
      return [{ kind: 'ended' }];
    case 'result-generated': {
      const sentence = message.payload?.output?.sentence;
      const events: AsrEvent[] = [];
      const duration = message.payload?.usage?.duration;
      if (typeof duration === 'number' && Number.isSafeInteger(duration) && duration >= 0)
        events.push({ kind: 'usage', audioSeconds: duration });
      if (sentence && !sentence.heartbeat && sentence.text)
        events.push({ kind: sentence.sentence_end ? 'final' : 'partial', text: sentence.text });
      return events;
    }
    case 'task-failed':
      return [{ kind: 'error', cause: dashScopeFailure(message) }];
    default:
      return [];
  }
}

class DashScopeClient implements AsrStreamClient {
  private readonly queue = new AsrEventQueue();
  private closed = false;
  private idleTimer: NodeJS.Timeout | null = null;
  get upstreamRequestId() {
    return this.taskId;
  }

  constructor(
    private readonly socket: WebSocket,
    private readonly taskId: string
  ) {
    socket.on('message', (raw: Buffer, isBinary: boolean) => {
      if (raw.byteLength > MAX_MESSAGE_BYTES) {
        socket.close(1009, 'message too big');
        return;
      }
      if (isBinary) return; // Duplex results are text frames; ignore binaries.
      const events = parseDashScopeMessage(raw.toString('utf8'));
      let terminal = false;
      for (const event of events) {
        this.queue.push(event);
        if (event.kind === 'error' || event.kind === 'ended') terminal = true;
      }
      this.resetIdle();
      if (terminal) void this.close();
    });
    socket.on('error', (error) => {
      this.queue.push({ kind: 'error', cause: error });
      this.terminate();
    });
    socket.on('close', () => this.terminate());
    this.resetIdle();
  }

  private resetIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.terminate(), READ_IDLE_MS);
    this.idleTimer.unref?.();
  }

  private terminate(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.queue.end();
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close();
  }

  /** Legacy SendAudio: binary PCM frames. */
  async sendAudio(pcm: Uint8Array): Promise<void> {
    await this.write(pcm);
  }

  /** Legacy Finish: finish-task control message. */
  async finish(): Promise<void> {
    const finishTask = {
      header: { action: 'finish-task', task_id: this.taskId, streaming: 'duplex' },
      payload: { input: {} }
    };
    await this.write(JSON.stringify(finishTask));
  }

  events(): AsyncIterable<AsrEvent> {
    return this.queue.iterator();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.terminate();
  }

  private write(payload: string | Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('asr outbound: write timed out')),
        WRITE_TIMEOUT_MS
      );
      this.socket.send(payload, (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      });
    });
  }
}

/** Legacy dialAliyunDashScopeAt: endpoint injectable for tests. */
export function dialAliyunDashScopeAt(
  config: Readonly<Record<string, string>>,
  endpoint: string
): Promise<AsrStreamClient> {
  const taskId = randomUUID();
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint, {
      handshakeTimeout: DIAL_TIMEOUT_MS,
      maxPayload: MAX_MESSAGE_BYTES,
      perMessageDeflate: false,
      headers: {
        Authorization: `Bearer ${config.apiKey ?? ''}`,
        'user-agent': 'tlaic-asr-relay/1'
      }
    });
    const fail = (error: unknown): void => {
      socket.removeAllListeners();
      socket.close();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    socket.once('error', fail);
    socket.once('open', () => {
      const runTask = {
        header: { action: 'run-task', task_id: taskId, streaming: 'duplex' },
        payload: {
          task_group: 'audio',
          task: 'asr',
          function: 'recognition',
          model: config.model || DASHSCOPE_MODEL,
          input: {},
          parameters: { format: 'pcm', sample_rate: 16000, heartbeat: true }
        }
      };
      socket.send(JSON.stringify(runTask), (error) => {
        if (error) {
          fail(error);
          return;
        }
        // Await the task-started acknowledgement before resolving.
        socket.once('message', (raw: Buffer) => {
          socket.removeListener('error', fail);
          let message: DashScopeMessage;
          try {
            message = JSON.parse(raw.toString('utf8')) as DashScopeMessage;
          } catch (parseError) {
            fail(parseError);
            return;
          }
          if (message.header?.event === 'task-failed') {
            fail(dashScopeFailure(message));
            return;
          }
          if (message.header?.event !== 'task-started' || message.header.task_id !== taskId) {
            fail(new AsrProviderError('aliyun_dashscope', 'unexpected task start acknowledgement'));
            return;
          }
          resolve(new DashScopeClient(socket, taskId));
        });
      });
    });
  });
}

/** Legacy dialAliyunDashScope. */
export function dialAliyunDashScope(
  config: Readonly<Record<string, string>>
): Promise<AsrStreamClient> {
  return dialAliyunDashScopeAt(config, DASHSCOPE_INFERENCE_URL);
}
