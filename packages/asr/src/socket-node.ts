import WebSocket from 'ws';
import type { SpeechSocketDialer } from './speech-relay.js';
/** Node transport only; framing and ready/final/close behavior live in the shared ASR owner. */
export const dialNodeSpeechSocket: SpeechSocketDialer = (url, options) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url, [...(options.protocols ?? [])], {
      headers: options.headers,
      followRedirects: false,
      handshakeTimeout: 15000,
      maxPayload: 1 << 20,
      perMessageDeflate: false
    });
    const frames: Array<string | Uint8Array> = [];
    let done = false;
    let failure: Error | undefined;
    let pending:
      | {
          resolve: (value: IteratorResult<string | Uint8Array>) => void;
          reject: (error: Error) => void;
        }
      | undefined;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      failure = error;
      options.signal?.removeEventListener('abort', abort);
      if (pending) {
        if (error) pending.reject(error);
        else pending.resolve({ value: undefined, done: true });
        pending = undefined;
      }
    };
    const abort = () => {
      const error = new Error('speech_transport_cancelled');
      reject(error);
      finish(error);
      socket.terminate();
    };
    socket.on('message', (data: Buffer, binary) => {
      const value = binary ? new Uint8Array(data) : data.toString();
      if (done) return;
      if (pending) {
        pending.resolve({ value, done: false });
        pending = undefined;
      } else if (frames.length < 256) frames.push(value);
      else {
        finish(new Error('speech_transport_overflow'));
        socket.terminate();
      }
    });
    socket.on('error', () => {
      const error = new Error('speech_transport_failed');
      reject(error);
      finish(error);
      socket.terminate();
    });
    socket.on('close', () => {
      reject(new Error('speech_transport_closed'));
      finish();
    });
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    socket.once('open', () =>
      resolve({
        send: (value) =>
          new Promise<void>((ack, fail) => {
            if (socket.readyState !== WebSocket.OPEN) {
              fail(new Error('speech_transport_closed'));
              return;
            }
            const timer = setTimeout(() => {
              socket.terminate();
              fail(new Error('speech_transport_write_timeout'));
            }, 15000);
            timer.unref();
            socket.send(value, (error) => {
              clearTimeout(timer);
              if (error) fail(new Error('speech_transport_write_failed'));
              else ack();
            });
          }),
        messages: {
          [Symbol.asyncIterator]: () => ({
            next: () => {
              const value = frames.shift();
              if (value !== undefined) return Promise.resolve({ value, done: false as const });
              if (failure) return Promise.reject(failure);
              if (done) return Promise.resolve({ value: undefined, done: true as const });
              return new Promise<IteratorResult<string | Uint8Array>>((resolve, reject) => {
                pending = { resolve, reject };
              });
            }
          })
        },
        close: async () => {
          finish();
          socket.terminate();
        }
      })
    );
  });
