import { basename, isAbsolute } from 'node:path';
import type { NativeRunningSession } from './native-running.js';
import { object, statusSocket } from './native-status-socket.js';

const reference = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value);
// eslint-disable-next-line no-control-regex -- Native paths are untrusted metadata.
const PATH_CONTROL = /[\x00-\x1f]/;
const pathOf = (value: unknown) =>
  typeof value === 'string' &&
  value.length <= 4096 &&
  isAbsolute(value) &&
  !PATH_CONTROL.test(value)
    ? value
    : null;
const titleOf = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : fallback;

/** Desktop IPC versions verified against 0.154.0-alpha.1. Never claims ownership or handles app requests. */
export async function readCodexDesktopRunning(
  path: string,
  candidates: readonly string[],
  signal: AbortSignal
): Promise<NativeRunningSession[]> {
  if (candidates.length > 500 || candidates.some((id) => !reference(id)))
    throw new Error('native_status_inventory');
  const client = await statusSocket(path, 'length', signal);
  let sequence = 0;
  let clientId: string | undefined;
  const request = (method: string, params: object, version: number) => {
    const requestId = `keeco-status-${++sequence}`;
    return client.exchange(
      {
        type: 'request',
        requestId,
        method,
        params,
        version,
        sourceClientId: clientId,
        timeoutMs: 1500
      },
      (message) =>
        message.type === 'response' && message.requestId === requestId ? message : undefined
    );
  };
  client.listen((message) => {
    if (message.type === 'client-discovery-request')
      client.send({
        type: 'client-discovery-response',
        requestId: message.requestId,
        response: { canHandle: false }
      });
  });
  try {
    const initialized = await request('initialize', { clientType: 'keeco-status' }, 0);
    if (initialized.resultType !== 'success' || !reference(object(initialized.result).clientId))
      throw new Error('native_status_protocol');
    clientId = object(initialized.result).clientId as string;
    // Discovery of an unowned thread takes up to 10s in this protocol. Bound the
    // entire inventory and query concurrently, rather than timing out a partial count.
    const owners = await Promise.all(
      [...new Set(candidates)].map(async (id) => {
        const owner = await request(
          'thread-owner-discovery',
          { hostId: 'local', conversationId: id },
          1
        );
        if (owner.resultType === 'error' && owner.error === 'no-client-found') return null;
        if (owner.resultType !== 'success' || !reference(owner.handledByClientId))
          throw new Error('native_status_owner');
        return { id, owner };
      })
    );
    // With no responding owner, protocol support is unverified rather than a known zero.
    if (!owners.some(Boolean)) throw new Error('native_status_no_owner');
    // Capture after discovery finishes so a slow unowned peer cannot age the count.
    const rows = await Promise.all(
      owners.map(async (entry) => {
        if (!entry) return null;
        const { id, owner } = entry;
        const following = (enabled: boolean) => ({
          type: 'broadcast',
          method: 'thread-stream-following-changed',
          sourceClientId: clientId,
          version: 1,
          targetClientIds: [owner.handledByClientId],
          params: { hostId: 'local', conversationId: id, following: enabled }
        });
        try {
          const state = await client.exchange(
            following(true),
            (message) => {
              const params = object(message.params);
              if (
                message.type !== 'broadcast' ||
                message.method !== 'thread-stream-state-changed' ||
                message.sourceClientId !== owner.handledByClientId ||
                params.hostId !== 'local' ||
                params.conversationId !== id
              )
                return undefined;
              if (message.version !== 11) throw new Error('native_status_version');
              const change = object(params.change);
              if (change.type !== 'snapshot') return undefined;
              const state = object(change.conversationState);
              if (state.id !== id || state.hostId !== 'local')
                throw new Error('native_status_schema');
              return {
                threadRuntimeStatus: state.threadRuntimeStatus,
                title: state.title,
                cwd: state.cwd
              };
            },
            2500
          );
          const status = object(state.threadRuntimeStatus);
          if (!['active', 'idle', 'notLoaded', 'systemError'].includes(String(status.type)))
            throw new Error('native_status_schema');
          if (status.type !== 'active') return null;
          if (
            !Array.isArray(status.activeFlags) ||
            status.activeFlags.some(
              (flag) => !['waitingOnApproval', 'waitingOnUserInput'].includes(String(flag))
            )
          )
            throw new Error('native_status_schema');
          if (status.activeFlags.length) return null;
          return {
            externalRef: id,
            title: titleOf(state.title, 'Codex'),
            projectPath: pathOf(state.cwd)
          };
        } finally {
          client.send(following(false));
        }
      })
    );
    return rows.filter((row): row is NativeRunningSession => row !== null);
  } finally {
    client.close();
  }
}

/** Server control protocol v1: process-local task activity, not history or PID inference. */
export async function readZCodeRunning(
  path: string,
  signal: AbortSignal
): Promise<NativeRunningSession[]> {
  const client = await statusSocket(path, 'line', signal);
  let sequence = 0;
  const request = (command: 'ping' | 'status' | 'running-tasks') => {
    const id = `keeco-status-${++sequence}`;
    return client
      .exchange(
        { id, command },
        (message) => {
          if (message.id !== id) return undefined;
          if (message.ok !== true) throw new Error('native_status_protocol');
          return { value: message.result };
        },
        2500
      )
      .then((result) => result.value);
  };
  try {
    if (object(await request('ping')).protocolVersion !== 1)
      throw new Error('native_status_version');
    const before = object(await request('status'));
    const tasks = await request('running-tasks');
    const after = object(await request('status'));
    if (
      before.protocolVersion !== 1 ||
      after.protocolVersion !== 1 ||
      before.state !== 'ready' ||
      after.state !== 'ready' ||
      !Number.isInteger(before.generation) ||
      before.generation !== after.generation ||
      !Array.isArray(tasks) ||
      tasks.length > 5000 ||
      before.runningTaskCount !== tasks.length ||
      after.runningTaskCount !== tasks.length
    )
      throw new Error('native_status_incomplete');
    const sessions = new Map<string, NativeRunningSession>();
    for (const task of tasks) {
      const row = object(task);
      const path = pathOf(row.workspacePath);
      if (!reference(row.sessionId) || !path) throw new Error('native_status_schema');
      sessions.set(row.sessionId, {
        externalRef: row.sessionId,
        title: basename(path) || 'ZCode',
        projectPath: path
      });
    }
    return [...sessions.values()];
  } finally {
    client.close();
  }
}
