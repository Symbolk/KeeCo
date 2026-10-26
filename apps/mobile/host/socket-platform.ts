import { encodeBase64Text, decodeBase64Text } from '@keeco/contracts/base64';
import type { TrustedSocketFacility } from '../src/trusted-socket.js';
import type { SpeechSocketDialer } from '@keeco/asr/portable';

/** Native I/O only. Model authorization and speech protocols remain shared owners. */
export function mobileSocketDialer(facility: TrustedSocketFacility): {
  dial: SpeechSocketDialer;
  close(): void;
} {
  let disposed = false;
  const clients = new Set<() => void>();
  function call<T>(
    operation: Parameters<TrustedSocketFacility['call']>[0],
    payload: unknown = {}
  ): T {
    const result = JSON.parse(facility.call(operation, JSON.stringify(payload))) as {
      value: T;
      error?: string;
    };
    if (result.error) throw new Error(`socket_${result.error}`);
    return result.value;
  }
  const encode = encodeBase64Text;
  const decode = decodeBase64Text;
  const dial: SpeechSocketDialer = async (url, options) => {
    if (disposed) throw new Error('socket_closed');
    options.signal?.throwIfAborted();
    const id = call<number>('open', {
      url,
      headers: options.headers,
      protocols: options.protocols ?? []
    });
    let ended = false;
    let ready = false;
    let failure: Error | undefined;
    let writing = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake: (() => void) | undefined;
    const messages: Array<string | Uint8Array> = [];
    const writes = new Map<number, { resolve(): void; reject(error: Error): void }>();
    let resolveOpen!: () => void;
    let rejectOpen!: (error: Error) => void;
    const opened = new Promise<void>((resolve, reject) => {
      resolveOpen = resolve;
      rejectOpen = reject;
    });
    const close = (error?: Error) => {
      if (ended) return;
      ended = true;
      failure = error;
      if (timer !== undefined) clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      try {
        call('close', { id });
      } catch {
        /* native close is idempotent */
      }
      clients.delete(close);
      if (!ready) rejectOpen(error ?? new Error('socket_closed'));
      for (const entry of writes.values()) entry.reject(error ?? new Error('socket_closed'));
      writes.clear();
      wake?.();
    };
    const abort = () => close(new Error('socket_cancelled'));
    clients.add(close);
    options.signal?.addEventListener('abort', abort, { once: true });
    const started = Date.now();
    const poll = () => {
      if (ended) return;
      try {
        if (!ready && Date.now() - started > 15000) throw new Error('socket_timeout');
        const events = call<
          Array<{ kind: string; data?: string; binary?: boolean; writeId?: number; code?: string }>
        >('poll', { id });
        for (const event of events) {
          if (event.kind === 'ready') {
            ready = true;
            resolveOpen();
          } else if (event.kind === 'message') {
            if (messages.length >= 32) throw new Error('socket_backpressure');
            messages.push(event.binary ? decode(event.data ?? '') : (event.data ?? ''));
            wake?.();
          } else if (event.kind === 'written') {
            writes.get(event.writeId!)?.resolve();
            writes.delete(event.writeId!);
          } else if (event.kind === 'error') close(new Error(`socket_${event.code ?? 'network'}`));
          else if (event.kind === 'closed') close();
        }
      } catch (error) {
        close(error instanceof Error ? error : new Error('socket_network'));
      }
      if (!ended) timer = setTimeout(poll, 20);
    };
    timer = setTimeout(poll, 0);
    await opened;
    return {
      async send(data) {
        if (ended) throw failure ?? new Error('socket_closed');
        if (writes.size >= 32) throw new Error('socket_backpressure');
        const writeId = ++writing;
        const done = new Promise<void>((resolve, reject) => {
          writes.set(writeId, { resolve, reject });
        });
        try {
          call('send', {
            id,
            writeId,
            binary: typeof data !== 'string',
            data: typeof data === 'string' ? data : encode(data)
          });
        } catch (error) {
          writes.delete(writeId);
          close(error instanceof Error ? error : new Error('socket_network'));
          throw error;
        }
        await done;
      },
      messages: {
        async *[Symbol.asyncIterator]() {
          try {
            while (!ended || messages.length) {
              const message = messages.shift();
              if (message !== undefined) {
                yield message;
                continue;
              }
              await new Promise<void>((resolve) => {
                wake = resolve;
              });
              wake = undefined;
            }
            if (failure) throw failure;
          } finally {
            close();
          }
        }
      },
      async close() {
        close();
      }
    };
  };
  return {
    dial,
    close() {
      disposed = true;
      for (const close of [...clients]) close();
      call('dispose');
    }
  };
}
