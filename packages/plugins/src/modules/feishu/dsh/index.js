import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

export const inject = ['tools'];

async function readConnection(path) {
  if (typeof path !== 'string' || !isAbsolute(path))
    throw Error('Configure connectionFile on the feishu-calendar profile entry');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 16384 || (process.platform !== 'win32' && stat.mode & 0o077))
      throw Error('Expected a private connection file of at most 16 KiB');
    const contents = await file.readFile('utf8');
    let connection;
    try {
      connection = JSON.parse(contents);
    } catch {
      throw Error('Invalid JSON in the private connection file');
    }
    const { origin, deviceKey, connectionId } = connection ?? {};
    if (
      ![origin, deviceKey, connectionId].every((value) => typeof value === 'string' && value.trim())
    )
      throw Error('Expected origin, deviceKey and connectionId in the connection file');
    return { origin, deviceKey, connectionId };
  } finally {
    await file.close();
  }
}

async function readCalendar(path, operationId, input, signal) {
  const { origin, deviceKey, connectionId } = await readConnection(path);
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw Error('Expected an HTTPS KeeCo origin or an HTTP loopback origin');
  const response = await globalThis.fetch(new URL('/api/v1/connections/remote/invoke', origin), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + deviceKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      connectorId: 'feishu-calendar',
      connectionId,
      operationId,
      operationVersion: '2.0.0',
      input
    }),
    redirect: 'error',
    signal: globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(60000)])
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error('KeeCo calendar request failed (HTTP ' + response.status + ')');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw Error('Calendar response exceeds 4 MiB');
    chunks.push(chunk);
  }
  const payload = JSON.parse(globalThis.Buffer.concat(chunks).toString('utf8'));
  if (
    payload?.outcome !== 'succeeded' ||
    payload.connection?.connectionId !== connectionId ||
    payload.connection?.providerId !== 'feishu' ||
    payload.decision?.effect !== 'allow' ||
    !(payload.decision.expiresAt === null || Date.parse(payload.decision.expiresAt) > Date.now()) ||
    !Array.isArray(payload.output?.[operationId === 'read-events' ? 'events' : 'calendars'])
  )
    throw Error('KeeCo returned an invalid or unauthorized calendar result');
  return payload.output;
}

function render(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value) }];
}
export function apply(ctx, config = {}) {
  ctx.tools.register({
    name: 'feishu_list_calendars',
    description: 'List calendars visible to the configured Feishu connection.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    sideEffect: 'none',
    output: {
      schema: {
        type: 'object',
        properties: { calendars: { type: 'array', items: { type: 'object' } } },
        required: ['calendars']
      },
      render
    },
    execute: (args, exec) =>
      readCalendar(config.connectionFile, 'list-calendars', args, exec.signal)
  });
  ctx.tools.register({
    name: 'feishu_read_events',
    description: 'Read events from a Feishu calendar during an ISO 8601 time range.',
    parameters: {
      type: 'object',
      properties: {
        calendarId: { type: 'string' },
        from: { type: 'string' },
        to: { type: 'string' }
      },
      required: ['calendarId', 'from', 'to'],
      additionalProperties: false
    },
    sideEffect: 'none',
    output: {
      schema: {
        type: 'object',
        properties: { events: { type: 'array', items: { type: 'object' } } },
        required: ['events']
      },
      render
    },
    execute: (args, exec) => readCalendar(config.connectionFile, 'read-events', args, exec.signal)
  });
}
