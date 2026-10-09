import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 23 — the two legacy collaboration WebSocket channels
// over the assembled stack (real TCP upgrade, real frames — the contract
// suites tests/collaboration-ws*.test.ts run in-process; this batch proves
// the live wiring end to end).
//
// Collaboration Channel (server push):
//   - unauthenticated upgrade is refused;
//   - a mismatched subprotocol is refused (1002 policy violation);
//   - an authenticated upgrade on tlaic.collaboration-channel.v1 streams
//     CollaborationEventView frames for a REAL collaboration — a message
//     posted over the unified REST surface is observed as a pushed frame
//     with the legacy shape (eventId, collaborationId, monotonic sequence,
//     type, actor, payload, occurredAt);
//
// Collaboration Runtime Channel (full duplex):
//   - unauthenticated upgrade is refused;
//   - the first frame is connection.ready {connectionId, protocol,
//     heartbeatSeconds:20};
//   - an unknown command answers error/command.rejected with the command's
//     correlationId and code command_unknown;
//   - a collaboration-scoped command sent without a collaborationId
//     (input.append) answers command_invalid "collaboration scope required"
//     — never silently swallowed (input.append itself is a real command
//     since the batch-24-era protocol);
//   - plain collaboration.subscribe replays the backlog and acks (the ack
//     rides behind the replayed events); replay.started/replay.completed
//     envelopes are asserted on the connection.resume path below;
//   - reusing an acknowledged command id answers command_id_conflict.
//
// Exit 0 = every assertion held. Unique keys per run; the created
// collaboration is left in place (no delete endpoint exists on the legacy
// surface).
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch23-collaboration-ws.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { randomUUID } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import WebSocket from 'ws';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
const email = flag('email', 'p19-batch8@keeco.local');
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;
const wsBase = url.replace(/^http/, 'ws');
const runKey = randomUUID().slice(0, 8);

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

async function call(method, path, cookie, body) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json };
}

const login = await httpFetch(`${url}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password })
});
const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
if (login.status !== 200 || cookie === '') {
  fail(`login: ${login.status}`);
  process.exit(1);
}

/** A websocket that queues parsed frames and supports timed pulls. */
function connect(path, protocol) {
  const socket = new WebSocket(`${wsBase}${path}`, protocol, {
    headers: { cookie }
  });
  const frames = [];
  const waiters = [];
  const client = {
    socket,
    send: (frame) => socket.send(JSON.stringify(frame)),
    next: (timeoutMs = 4_000) => {
      const queued = frames.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      // A timed-out wait must WITHDRAW its waiter: an orphaned waiter would
      // swallow the next arriving frame into a lost race (frames vanished
      // mid-batch until this was fixed).
      return new Promise((resolve) => {
        let timer;
        const waiter = (frame) => {
          clearTimeout(timer);
          resolve(frame);
        };
        waiters.push(waiter);
        timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          resolve(null);
        }, timeoutMs);
      });
    },
    /** Collects frames until the predicate holds on the latest frame. */
    until: async (predicate, timeoutMs = 6_000) => {
      const collected = [];
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const remaining = deadline - Date.now();
        const frame = await client.next(Math.min(remaining, 1_000));
        if (frame === null) continue;
        collected.push(frame);
        if (predicate(frame)) return collected;
      }
      throw new Error(
        `timed out waiting for a matching frame; got ${JSON.stringify(collected).slice(0, 300)}`
      );
    },
    close: () => socket.close()
  };
  socket.on('message', (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      frame = undefined;
    }
    const waiter = waiters.shift();
    if (waiter) waiter(frame);
    else frames.push(frame);
  });
  return client;
}

/** An upgrade the server must refuse: resolves only on error/close. */
function expectRefused(path, protocol, label) {
  return new Promise((resolve) => {
    const socket = new WebSocket(`${wsBase}${path}`, protocol, {
      headers: { cookie }
    });
    let opened = false;
    socket.once('open', () => {
      opened = true;
      fail(`${label}: upgrade unexpectedly opened`);
      socket.close();
      resolve();
    });
    socket.once('error', () => resolve());
    socket.once('close', () => {
      if (!opened) resolve();
    });
  });
}

// ---- a real collaboration (unified surface; the legacy self create
// honestly 503s by design), driven by a real message so the event journal
// carries a domain event to stream
const me = await call('GET', '/api/center/v1/me', cookie);
const userId = me.json?.['user']?.['id'] ?? me.json?.['id'];
if (me.status !== 200 || typeof userId !== 'string' || userId === '') {
  fail(`me/profile: ${me.status} ${JSON.stringify(me.json).slice(0, 200)}`);
  process.exit(1);
}

// Legacy self create is an honest redirect-to-unified boundary.
const selfCreate = await call('POST', '/api/self/v1/collaborations', cookie, {
  name: `p19-batch23-self-${runKey}`
});
if (
  selfCreate.status !== 503 ||
  selfCreate.json?.['error']?.['code'] !== 'collaboration_creation_via_self_unavailable'
) {
  fail(
    `self create boundary: ${selfCreate.status} ${JSON.stringify(selfCreate.json).slice(0, 160)}`
  );
}
// Legacy self rename used to be an honest 503 (version column pending);
// batch 24 implemented the real CAS rename, so an unknown collaboration now
// honestly 404s instead. The real rename contract is asserted by
// p19-live-batch24-collaboration-rename.mjs.
const selfRename = await call('POST', '/api/self/v1/collaborations/rename', cookie, {
  collaborationId: 'colb-absent',
  name: 'whatever',
  expectedVersion: 1
});
if (selfRename.status !== 404) {
  fail(
    `self rename boundary: ${selfRename.status} ${JSON.stringify(selfRename.json).slice(0, 160)}`
  );
}

const created = await call('POST', '/api/v1/collaborations', cookie, {
  kind: 'task',
  purpose: 'general',
  title: `p19-batch23-${runKey}`,
  ownerId: userId
});
if (created.status !== 201) {
  fail(`collaboration create: ${created.status} ${JSON.stringify(created.json).slice(0, 200)}`);
  process.exit(1);
}
const collaborationId = created.json?.['collaboration']?.['collaborationId'];
if (typeof collaborationId !== 'string' || collaborationId === '') {
  fail(`collaboration id: ${JSON.stringify(created.json).slice(0, 200)}`);
  process.exit(1);
}

// ============================================================ read channel
// No-cookie refusal (the upgrade arbiter never sees a session principal).
await new Promise((resolve) => {
  const socket = new WebSocket(
    `${wsBase}/api/self/v1/collaboration-channel?collaborationId=${collaborationId}&afterSequence=0`,
    'tlaic.collaboration-channel.v1'
  );
  let opened = false;
  socket.once('open', () => {
    opened = true;
    fail('channel unauthenticated upgrade unexpectedly opened');
    socket.close();
    resolve();
  });
  socket.once('error', () => resolve());
  socket.once('close', () => {
    if (!opened) resolve();
  });
});
await expectRefused(
  `/api/self/v1/collaboration-channel?collaborationId=${collaborationId}&afterSequence=0`,
  'something.else.v9',
  'channel wrong subprotocol'
);

const channel = connect(
  `/api/self/v1/collaboration-channel?collaborationId=${collaborationId}&afterSequence=0`,
  'tlaic.collaboration-channel.v1'
);
await new Promise((resolve, reject) => {
  channel.socket.once('open', resolve);
  channel.socket.once('error', reject);
});

// Generate an event over REST (a real message post); the channel must push
// it as a legacy CollaborationEventView frame.
const posted = await call('POST', `/api/v1/collaborations/${collaborationId}/messages`, cookie, {
  type: 'text',
  authorType: 'human',
  authorId: userId,
  content: `p19-batch23 ${runKey}`
});
if (posted.status !== 201) {
  fail(`message post: ${posted.status} ${JSON.stringify(posted.json).slice(0, 200)}`);
}
const messageId = posted.json?.['message']?.['messageId'];

try {
  const frames = await channel.until(
    (frame) =>
      frame?.['collaborationId'] === collaborationId && frame?.['type'] === 'message.posted',
    8_000
  );
  const frame = frames[frames.length - 1];
  const sequence = frame['sequence'];
  if (
    typeof frame['eventId'] !== 'string' ||
    frame['eventId'] === '' ||
    typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence) ||
    sequence <= 0 ||
    typeof frame['actor'] !== 'object' ||
    frame['actor'] === null ||
    typeof frame['occurredAt'] !== 'string' ||
    typeof frame['payload'] !== 'object' ||
    frame['payload'] === null
  ) {
    fail(`channel frame shape: ${JSON.stringify(frame).slice(0, 300)}`);
  }
  // The pushed frame must be the REST message event itself.
  if (messageId && frame['payload']?.['messageId'] !== messageId) {
    fail(
      `channel frame is not the message event: ${JSON.stringify(frame['payload']).slice(0, 160)}`
    );
  }
} catch (error) {
  fail(`channel event frame: ${error.message}`);
}
channel.close();

// ========================================================== runtime channel
await new Promise((resolve) => {
  const socket = new WebSocket(
    `${wsBase}/api/self/v1/collaboration-runtime-channel`,
    'tlaic.collaboration-runtime.v1'
  );
  let opened = false;
  socket.once('open', () => {
    opened = true;
    fail('runtime unauthenticated upgrade unexpectedly opened');
    socket.close();
    resolve();
  });
  socket.once('error', () => resolve());
  socket.once('close', () => {
    if (!opened) resolve();
  });
});
await expectRefused(
  '/api/self/v1/collaboration-runtime-channel',
  'something.else.v9',
  'runtime wrong subprotocol'
);

const runtime = connect(
  '/api/self/v1/collaboration-runtime-channel',
  'tlaic.collaboration-runtime.v1'
);
await new Promise((resolve, reject) => {
  runtime.socket.once('open', resolve);
  runtime.socket.once('error', reject);
});

try {
  const ready = await runtime.next();
  if (
    ready?.['kind'] !== 'event' ||
    ready?.['type'] !== 'connection.ready' ||
    typeof ready?.['payload']?.['connectionId'] !== 'string' ||
    ready['payload']['heartbeatSeconds'] !== 20
  ) {
    fail(`connection.ready: ${JSON.stringify(ready).slice(0, 300)}`);
  }

  runtime.send({ version: 1, kind: 'command', type: 'nope.nope', id: `b23-u-${runKey}` });
  const unknown = await runtime.until(
    (frame) => frame?.['kind'] === 'error' && frame?.['payload']?.['code'] === 'command_unknown'
  );
  const unknownFrame = unknown[unknown.length - 1];
  if (
    unknownFrame['type'] !== 'command.rejected' ||
    unknownFrame['correlationId'] !== `b23-u-${runKey}`
  ) {
    fail(`command_unknown envelope: ${JSON.stringify(unknownFrame).slice(0, 300)}`);
  }

  // input.append is a real collaboration-scoped command now (batch 24-era
  // protocol); without a collaborationId it is refused command_invalid
  // "collaboration scope required", still carrying the command correlation.
  runtime.send({ version: 1, kind: 'command', type: 'input.append', id: `b23-i-${runKey}` });
  const unsupported = await runtime.until(
    (frame) => frame?.['kind'] === 'error' && frame?.['payload']?.['code'] === 'command_invalid'
  );
  if (unsupported[unsupported.length - 1]['correlationId'] !== `b23-i-${runKey}`) {
    fail('command_invalid correlationId');
  }

  runtime.send({
    version: 1,
    kind: 'command',
    type: 'collaboration.subscribe',
    id: `b23-s-${runKey}`,
    collaborationId,
    payload: { afterSequence: 0 }
  });
  // Plain subscribe replays the backlog then acks (replay.started/completed
  // envelopes belong to connection.resume, proven below on a fresh socket).
  const replay = await runtime.until(
    (frame) =>
      frame?.['kind'] === 'ack' &&
      frame?.['correlationId'] === `b23-s-${runKey}` &&
      frame?.['payload']?.['subscribed'] === true
  );
  const replayAck = replay[replay.length - 1];
  if (replayAck['kind'] !== 'ack') fail('subscribe ack must ride behind the backlog');
  const replayedSeqs = replay
    .filter((frame) => typeof frame?.['sequence'] === 'number')
    .map((frame) => frame['sequence']);
  for (let i = 1; i < replayedSeqs.length; i += 1) {
    if (replayedSeqs[i] <= replayedSeqs[i - 1]) fail('replay sequences not monotonic');
  }
  if (
    !replay.some(
      (frame) =>
        frame?.['type'] === 'collaboration.created' &&
        frame?.['collaborationId'] === collaborationId
    )
  ) {
    fail('collaboration.created missing from the replay');
  }
  const messageReplayed = replay.some(
    (frame) =>
      frame?.['type'] === 'message.posted' &&
      frame['collaborationId'] === collaborationId &&
      (!messageId || frame?.['payload']?.['messageId'] === messageId)
  );
  if (!messageReplayed) fail('message event missing from the replay');

  // Reusing an acknowledged command id is a conflict, never a re-run.
  runtime.send({
    version: 1,
    kind: 'command',
    type: 'collaboration.subscribe',
    id: `b23-s-${runKey}`,
    collaborationId,
    payload: { afterSequence: 0 }
  });
  const conflict = await runtime.until(
    (frame) => frame?.['kind'] === 'error' && frame?.['payload']?.['code'] === 'command_id_conflict'
  );
  if (conflict[conflict.length - 1]['correlationId'] !== `b23-s-${runKey}`) {
    fail('command_id_conflict correlationId');
  }
  runtime.close();

  // connection.resume on a fresh socket: replay.started → backlog →
  // replay.completed {lastSequence} → ack with per-subscription results.
  const resumed = connect(
    '/api/self/v1/collaboration-runtime-channel',
    'tlaic.collaboration-runtime.v1'
  );
  await new Promise((resolve, reject) => {
    resumed.socket.once('open', resolve);
    resumed.socket.once('error', reject);
  });
  const ready2 = await resumed.next();
  if (ready2?.['type'] !== 'connection.ready') fail('resume socket missing connection.ready');
  resumed.send({
    version: 1,
    kind: 'command',
    type: 'connection.resume',
    id: `b23-r-${runKey}`,
    payload: { subscriptions: [{ collaborationId, afterSequence: 0 }] }
  });
  const resumeReplay = await resumed.until(
    (frame) =>
      frame?.['kind'] === 'ack' &&
      frame?.['correlationId'] === `b23-r-${runKey}` &&
      Array.isArray(frame?.['payload']?.['results']),
    8_000
  );
  if (!resumeReplay.some((frame) => frame?.['type'] === 'replay.started')) {
    fail('resume missing replay.started');
  }
  const completed = resumeReplay.find((frame) => frame?.['type'] === 'replay.completed');
  const lastSequence = completed?.['payload']?.['lastSequence'];
  if (
    typeof lastSequence !== 'number' ||
    !Number.isSafeInteger(lastSequence) ||
    lastSequence <= 0
  ) {
    fail(`resume replay.completed lastSequence: ${JSON.stringify(completed).slice(0, 300)}`);
  }
  const result = resumeReplay[resumeReplay.length - 1]?.['payload']?.['results']?.[0];
  if (result?.['collaborationId'] !== collaborationId || result?.['subscribed'] !== true) {
    fail(`resume results: ${JSON.stringify(resumeReplay[resumeReplay.length - 1]).slice(0, 300)}`);
  }
  const messageReplayed2 = resumeReplay.some((frame) => frame?.['type'] === 'message.posted');
  if (!messageReplayed2) fail('message event missing from the resume replay');
  resumed.close();
} catch (error) {
  fail(`runtime channel: ${error.message}`);
}

if (failures > 0) {
  console.error(`P19 batch 23: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 23: collaboration WS channels verified against ${url} (run ${runKey})`);
