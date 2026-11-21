import { lstat, realpath } from 'node:fs/promises';
import { connect } from 'node:net';
import { userInfo } from 'node:os';
import { dirname } from 'node:path';

export const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Same-OS-user endpoints only, including Codex's owned long-path socket alias. */
export async function ownedStatusSocket(path: string): Promise<string> {
  const uid = userInfo().uid;
  const [alias, aliasParent] = await Promise.all([lstat(path), lstat(dirname(path))]);
  if (
    alias.uid !== uid ||
    !aliasParent.isDirectory() ||
    aliasParent.uid !== uid ||
    aliasParent.mode & 0o022
  )
    throw new Error('native_status_socket_denied');
  const target = await realpath(path);
  const [info, parent] = await Promise.all([lstat(target), lstat(dirname(target))]);
  if (
    !info.isSocket() ||
    info.uid !== uid ||
    !parent.isDirectory() ||
    parent.uid !== uid ||
    parent.mode & 0o022 ||
    (info.mode & 0o022 && parent.mode & 0o077)
  )
    throw new Error('native_status_socket_denied');
  return target;
}

/** Bounded, cancellable read-only protocol transport; each reader owns its connection. */
export async function statusSocket(path: string, framing: 'length' | 'line', signal: AbortSignal) {
  const target = await ownedStatusSocket(path);
  signal.throwIfAborted();
  const socket = connect(target);
  const max = framing === 'length' ? 32 * 1024 * 1024 : 64 * 1024;
  let buffer: Buffer = Buffer.alloc(0);
  let failure: Error | undefined;
  const listeners = new Set<(message: Record<string, unknown>) => void>();
  const failures = new Set<(error: Error) => void>();
  const fail = () => {
    failure ??= new Error('native_status_disconnected');
    for (const reject of failures) reject(failure);
    socket.destroy();
  };
  socket.on('error', fail);
  socket.on('close', fail);
  signal.addEventListener('abort', fail, { once: true });
  socket.on('close', () => signal.removeEventListener('abort', fail));
  const header = Buffer.alloc(4);
  let headerBytes = 0;
  let payload: Buffer | undefined;
  let payloadBytes = 0;
  let totalBytes = 0;
  const dispatch = (bytes: Buffer) => {
    const message = object(JSON.parse(bytes.toString('utf8')));
    for (const listener of listeners) listener(message);
  };
  socket.on('data', (data) => {
    try {
      totalBytes += data.length;
      if (totalBytes > 128 * 1024 * 1024) throw new Error('native_status_read_limit');
      if (framing === 'line') {
        buffer = Buffer.concat([buffer, data]);
        let newline: number;
        while ((newline = buffer.indexOf(10)) !== -1) {
          if (newline > max) throw new Error('native_status_frame_limit');
          dispatch(buffer.subarray(0, newline));
          buffer = buffer.subarray(newline + 1);
        }
        if (buffer.length > max) throw new Error('native_status_frame_limit');
        return;
      }
      // Allocate each bounded payload once; large desktop snapshots must not
      // cause quadratic copying. Only the status projection survives dispatch.
      let offset = 0;
      while (offset < data.length) {
        if (!payload) {
          const copied = data.copy(header, headerBytes, offset, offset + 4 - headerBytes);
          headerBytes += copied;
          offset += copied;
          if (headerBytes < 4) continue;
          const size = header.readUInt32LE(0);
          if (!size || size > max) throw new Error('native_status_frame_limit');
          payload = Buffer.allocUnsafe(size);
          payloadBytes = 0;
          headerBytes = 0;
        }
        const copied = data.copy(
          payload,
          payloadBytes,
          offset,
          offset + payload.length - payloadBytes
        );
        offset += copied;
        payloadBytes += copied;
        if (payloadBytes === payload.length) {
          const complete = payload;
          payload = undefined;
          dispatch(complete);
        }
      }
    } catch {
      fail();
    }
  });
  const send = (message: object) => {
    signal.throwIfAborted();
    if (failure || socket.destroyed) throw failure ?? new Error('native_status_disconnected');
    const body = Buffer.from(JSON.stringify(message));
    if (body.length > max) throw new Error('native_status_frame_limit');
    if (framing === 'line') socket.write(Buffer.concat([body, Buffer.from('\n')]));
    else {
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      socket.write(Buffer.concat([header, body]));
    }
  };
  // Register before sending so immediate responses cannot be lost.
  const exchange = <T>(
    message: object,
    accept: (message: Record<string, unknown>) => T | undefined,
    timeout = 12_000
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        listeners.delete(receive);
        failures.delete(failed);
      };
      const failed = (error: Error) => {
        cleanup();
        reject(error);
      };
      const receive = (response: Record<string, unknown>) => {
        try {
          const result = accept(response);
          if (result !== undefined) {
            cleanup();
            resolve(result);
          }
        } catch {
          failed(new Error('native_status_protocol'));
        }
      };
      const timer = setTimeout(() => failed(new Error('native_status_timeout')), timeout);
      listeners.add(receive);
      failures.add(failed);
      try {
        send(message);
      } catch {
        failed(new Error('native_status_disconnected'));
      }
    });
  return {
    send,
    exchange,
    listen: (listener: (message: Record<string, unknown>) => void) => listeners.add(listener),
    close: fail
  };
}
