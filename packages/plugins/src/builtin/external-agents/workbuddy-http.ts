import { PassThrough, Writable } from 'node:stream';
import { record } from './desktop-rpc.js';

/** WorkBuddy 5.8.3's advertised ACP streamable HTTP transport. The endpoint
 * must belong to the new broker-owned child; callers verify that ownership.
 * Session tokens here are newly issued connection tokens, never account auth.
 */
export async function workbuddyHttp(
  endpoint: string,
  signal: AbortSignal,
  gatewayPassword: string
) {
  const url = new URL(endpoint);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.pathname !== '/api/v1/acp' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error('external_agent_native_endpoint_invalid');
  if (!/^[a-f0-9]{64}$/.test(gatewayPassword))
    throw new Error('external_agent_native_transport_secret_required');
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  const stdout = new PassThrough();
  let finish!: (value: { code: number; signal: null }) => void;
  const ended = new Promise<{ code: number; signal: null }>((resolve) => {
    finish = resolve;
  });
  const close = () => {
    stop.abort();
    stdout.end();
    finish({ code: 0, signal: null });
  };
  const boundedText = async (response: Response) => {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if ((size += value.byteLength) > 2 * 1024 * 1024)
          throw new Error('external_agent_output_limit');
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString('utf8');
    } finally {
      await reader.cancel().catch(() => {});
    }
  };
  try {
    const opened = await fetch(`${endpoint}/connect`, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${gatewayPassword}`, 'x-codebuddy-request': '1' },
      signal: AbortSignal.any([active, AbortSignal.timeout(10_000)])
    });
    if (!opened.ok) throw new Error('external_agent_native_connection_rejected');
    const connection = record(JSON.parse(await boundedText(opened)));
    if (
      typeof connection.connectionId !== 'string' ||
      !connection.connectionId ||
      connection.connectionId.length > 256 ||
      typeof connection.sessionToken !== 'string' ||
      !connection.sessionToken ||
      connection.sessionToken.length > 2048 ||
      /[\r\n]/.test(connection.connectionId + connection.sessionToken)
    )
      throw new Error('external_agent_native_connection_invalid');
    const headers = {
      authorization: `Bearer ${gatewayPassword}`,
      'x-codebuddy-request': '1',
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'acp-connection-id': connection.connectionId,
      'acp-session-token': connection.sessionToken
    };
    const consume = async (response: Response) => {
      if (!response.ok) throw new Error('external_agent_native_connection_rejected');
      if (response.status === 202 || response.status === 204) return;
      if (response.headers.get('content-type')?.includes('text/event-stream')) {
        if (!response.body) throw new Error('external_agent_native_stream_missing');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '',
          event: string[] = [],
          size = 0;
        const line = (value: string) => {
          if (value === '') {
            if (event.length) stdout.write(`${JSON.stringify(JSON.parse(event.join('\n')))}\n`);
            event = [];
            size = 0;
          } else if (value.startsWith('data:')) {
            const data = value.slice(5).replace(/^ /, '');
            if ((size += Buffer.byteLength(data)) > 2 * 1024 * 1024)
              throw new Error('external_agent_output_limit');
            event.push(data);
          }
        };
        try {
          for (;;) {
            const { value, done } = await reader.read();
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            let end;
            while ((end = buffer.indexOf('\n')) >= 0) {
              line(buffer.slice(0, end).replace(/\r$/, ''));
              buffer = buffer.slice(end + 1);
            }
            if (Buffer.byteLength(buffer) > 2 * 1024 * 1024)
              throw new Error('external_agent_output_limit');
            if (done) {
              if (buffer) line(buffer);
              line('');
              break;
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      } else {
        const body = await boundedText(response);
        if (body) stdout.write(`${JSON.stringify(JSON.parse(body))}\n`);
      }
    };
    // Requests to the host (file IO and permission questions) and spontaneous
    // updates have a dedicated SSE stream. POSTs carry each RPC response.
    const events = await fetch(endpoint, { headers, redirect: 'error', signal: active });
    if (!events.ok || !events.headers.get('content-type')?.includes('text/event-stream')) {
      await events.body?.cancel();
      throw new Error('external_agent_native_stream_missing');
    }
    void consume(events)
      .finally(close)
      .catch(() => {});
    let inFlight = 0;
    const stdin = new Writable({
      write(chunk, _encoding, callback) {
        if (active.aborted || ++inFlight > 32) {
          close();
          callback(new Error('external_agent_native_connection_closed'));
          return;
        }
        // Do not serialize POSTs until their streams end: session/prompt waits
        // for file responses sent by subsequent POSTs on this same connection.
        void fetch(endpoint, {
          method: 'POST',
          headers,
          body: chunk,
          redirect: 'error',
          signal: active
        })
          .then(consume)
          .catch(close)
          .finally(() => {
            inFlight--;
          });
        callback();
      }
    });
    return { stdin, stdout, wait: () => ended, close };
  } catch (error) {
    close();
    throw error;
  }
}
