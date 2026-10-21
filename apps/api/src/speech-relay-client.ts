import WebSocket from 'ws';
import { AsrEventQueue, AsrError, type AsrStreamClient } from '@keeco/asr';
import { ASR_STREAM_PROTOCOL } from './asr.js';

/** Device credential is host-only; never sent to the renderer or a redirect destination. */
export function dialSpeechRelay(url: URL, deviceKey: string): Promise<AsrStreamClient> {
  return new Promise((resolve, reject) => {
    const queue = new AsrEventQueue(256);
    const socket = new WebSocket(url, ASR_STREAM_PROTOCOL, {
      headers: { authorization: `Bearer ${deviceKey}` },
      followRedirects: false,
      handshakeTimeout: 15000,
      maxPayload: 1 << 20,
      perMessageDeflate: false
    });
    let ready = false;
    const error = () => new AsrError('asr_unavailable', '企业转写连接已失效，请检查授权后重试。');
    const timer = setTimeout(() => {
      reject(error());
      socket.terminate();
    }, 15000);
    timer.unref();
    const write = (value: Buffer | string) =>
      new Promise<void>((done, fail) => {
        if (socket.readyState !== WebSocket.OPEN) {
          fail(error());
          return;
        }
        const pending = setTimeout(() => {
          socket.terminate();
          fail(error());
        }, 15000);
        pending.unref();
        socket.send(value, (cause) => {
          clearTimeout(pending);
          if (cause) fail(error());
          else done();
        });
      });
    socket.on('message', (raw: Buffer) => {
      try {
        const event = JSON.parse(raw.toString()) as { type: string; text?: string };
        if (event.type === 'ready' && !ready) {
          ready = true;
          clearTimeout(timer);
          resolve({
            sendAudio: (pcm) => write(pcm),
            finish: () => write('{"type":"stop"}'),
            events: () => queue.iterator(),
            close: async () => {
              clearTimeout(timer);
              queue.end();
              socket.terminate();
            }
          });
        } else if (event.type === 'partial' || event.type === 'final') {
          if (typeof event.text === 'string') queue.push({ kind: event.type, text: event.text });
        } else if (event.type === 'ended' || event.type === 'error') {
          if (!ready) reject(error());
          queue.push(
            event.type === 'ended' ? { kind: 'ended' } : { kind: 'error', cause: error() }
          );
          queue.end();
          clearTimeout(timer);
          socket.close();
        }
      } catch {
        socket.terminate();
      }
    });
    socket.on('error', () => {
      if (!ready) reject(error());
      queue.push({ kind: 'error', cause: error() });
      socket.terminate();
    });
    socket.on('close', () => {
      clearTimeout(timer);
      if (!ready) reject(error());
      queue.end();
    });
  });
}
