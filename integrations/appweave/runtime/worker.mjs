/* global Response, AbortController */
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
// This entire process is untrusted. Only bounded, validated broker operations
// can cross stdout; the OS denies direct networking, forks and personal files.
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
const pending = new Map();
let sequence = 0;
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    send({ type: 'request', id, method, params });
  });
console.log = console.info = console.warn = console.error = () => {};
const lines = createInterface({ input: process.stdin });
let started = false;
lines.on('line', async (line) => {
  const message = JSON.parse(line);
  if (message.type === 'response') {
    const receiver = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) receiver?.reject(Error(message.error));
    else receiver?.resolve(message.result);
    return;
  }
  if (message.type !== 'start' || started) return;
  started = true;
  try {
    globalThis.fetch = async (url, init = {}) => {
      if (typeof url !== 'string' && !(url instanceof URL))
        throw Error('appweave_fetch_url_required');
      const value = await rpc('fetch', {
        url: String(url),
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        body: init.body ?? null
      });
      return new Response(value.body, { status: value.status, headers: value.headers });
    };
    const browser = Object.fromEntries(
      ['text', 'click', 'fill', 'goto', 'url'].map((method) => [
        method,
        (params = {}) => rpc('browser.' + method, params)
      ])
    );
    const module = await import(pathToFileURL(join(message.source, 'src/index.ts')).href);
    const operation = module.operations?.[message.operationId];
    if (typeof operation !== 'function') throw Error('appweave_operation_export_missing');
    const ctx = {
      runId: message.runId,
      stateDir: message.stateDir,
      site: message.site,
      budget: { maxPages: 20, maxRetries: 0, timeoutMs: 30000 },
      signal: new AbortController().signal,
      log() {},
      browser
    };
    const result = await operation(message.input, ctx);
    send({ type: 'result', result });
  } catch (error) {
    send({ type: 'failure', error: String(error.message).slice(0, 2000) });
  }
});
