#!/usr/bin/env node
/**
 * FIRST-PARTY TRUSTED fixture ACP agent for tests/integration/acp-interop.test.ts.
 *
 * Built on the official @agentclientprotocol/sdk ROOT entry (stable stdio:
 * agent() app + ndJsonStream) in its own node process, so the client-role
 * tests exercise REAL cross-process ndjson stdio against an independently
 * written implementation. This is OUR OWN test software spawned by our own
 * test runner: it proves first-party interop and NOT untrusted-agent
 * isolation — untrusted peers require the P07 OS-isolation host, which this
 * card does not wire.
 *
 * Modes (argv):
 *   (default)      echo `echo:<prompt-count>:<text>`; a prompt starting with
 *                  "permission:" triggers session/request_permission
 *                  (allow_once/reject_once offered) and the reply reflects
 *                  the decision; session/cancel is honored (50ms poll, 2s
 *                  ceiling → stopReason "cancelled").
 *   --delay-ms N   stream 5 agent_message_chunk updates N ms apart before
 *                  the final reply (progress/backpressure).
 *   --hang         accept the prompt, emit one update, never respond.
 *   --pollute-mid  on the first prompt write a garbage (non-JSON) line to
 *                  stdout — a protocol violation — then hang.
 *   --exit-mid-turn  process.exit(3) immediately after the first prompt.
 *   --bad-version  answer initialize with protocolVersion 99.
 *   --fs-request   ask the host for fs/read_text_file and report the refusal
 *                  code in the reply (capability-not-integrated probe).
 *   --isolation-probe PATH  try readFileSync(PATH) and report readable or
 *                  the OS denial code (Seatbelt sibling-read probe).
 *   --env-probe NAME        report NAME's value (or absent) and whether PATH
 *                  exists in the child environment.
 *   --fs-use       exercise the host's fs capability under the session cwd:
 *                  read notes.txt, write out-<n>.txt, then probe a SIBLING
 *                  file outside the workspace root (expected refusal).
 *   --terminal-use exercise terminal capabilities: turn 1 creates /bin/echo,
 *                  waits exit, reads output; turn 2 reuses the TURN-1
 *                  terminal id (expected refusal), then creates and releases
 *                  a fresh one.
 *
 * Diagnostics go to stderr only (stdout is the protocol channel).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReadableStream, WritableStream } from 'node:stream/web';
import { setTimeout as sleep } from 'node:timers/promises';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const number = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? Number(argv[index + 1]) : undefined;
};
const string = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : undefined;
};

const delayMs = number('--delay-ms') ?? 0;
const isolationProbePath = string('--isolation-probe');
const envProbeName = string('--env-probe');
const errorCodeOf = (error) => (error && typeof error.code === 'number' ? error.code : 'none');

process.stderr.write('fixture-agent stderr diagnostic channel\n');

const app = agent({ name: 'keeco-acp-fixture' });

let canceled = false;
let promptCount = 0;
let sessionCount = 0;
let sessionCwd = '';
let firstTerminalId = null;

app.onRequest(methods.agent.initialize, () => {
  if (flag('--bad-version')) {
    return {
      protocolVersion: 99,
      agentCapabilities: {},
      agentInfo: { name: 'fixture-bad-version', version: '0.0.0' }
    };
  }
  return {
    protocolVersion: 1,
    agentCapabilities: { loadSession: false, promptCapabilities: {}, sessionCapabilities: {} },
    agentInfo: { name: 'keeco-acp-fixture', version: '1.0.0' }
  };
});

app.onRequest(methods.agent.session.new, (ctx) => {
  sessionCount += 1;
  sessionCwd = ctx.params.cwd ?? '';
  return { sessionId: `fixture-session-${sessionCount}` };
});

app.onNotification(methods.agent.session.cancel, () => {
  canceled = true;
});

app.onRequest(methods.agent.session.prompt, async (ctx) => {
  promptCount += 1;
  const n = promptCount;
  const sessionId = ctx.params.sessionId;
  const text = ctx.params.prompt
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');

  const emit = (chunk) =>
    ctx.client
      .notify(methods.client.session.update, {
        sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } }
      })
      .catch(() => undefined);

  if (flag('--exit-mid-turn')) process.exit(3);
  if (flag('--pollute-mid')) {
    // Protocol violation on the protocol channel: the client must fail the
    // stream, not interpret or buffer it.
    process.stdout.write('### GARBAGE NOT JSON ###\n');
    await sleep(60_000);
    return { stopReason: 'end_turn' };
  }
  if (flag('--fs-request')) {
    // Item 7 probe: ask the host for a file capability. The host must answer
    // with a precise method-level refusal (P07 not integrated), never
    // pretend, never hang.
    try {
      await ctx.client.request(methods.client.fs.readTextFile, {
        path: '/etc/hostname',
        sessionId
      });
      await emit('fs-unexpected-success');
      return { stopReason: 'end_turn' };
    } catch (error) {
      await emit(`fs-error:${error?.code ?? 'none'}`);
      return { stopReason: 'refusal' };
    }
  }
  if (isolationProbePath !== undefined) {
    // Seatbelt boundary probe: the OS (not this process) decides whether the
    // sibling path is readable; report the honest outcome either way.
    try {
      const content = readFileSync(isolationProbePath, 'utf8');
      await emit(`probe:readable:${content.slice(0, 24)}`);
    } catch (error) {
      await emit(`probe:denied:${error?.code ?? 'none'}`);
    }
    return { stopReason: 'end_turn' };
  }
  if (envProbeName !== undefined) {
    // Credential/environment probe: report the probed variable and whether
    // PATH leaked into the child environment.
    const value = process.env[envProbeName];
    const hasPath = typeof process.env.PATH === 'string';
    await emit(`env:${envProbeName}=${value ?? 'absent'}|path:${hasPath ? 'present' : 'absent'}`);
    return { stopReason: 'end_turn' };
  }
  if (flag('--fs-use')) {
    // Host fs capability under the per-turn workspace grant: read inside the
    // workspace, write inside it, then probe a SIBLING outside the root
    // (expected workspace refusal). Turn 2 re-reads turn 1's written file —
    // a fresh per-turn grant must allow it.
    const readPath = n === 1 ? `${sessionCwd}/notes.txt` : `${sessionCwd}/out-1.txt`;
    const parts = [];
    try {
      const read = await ctx.client.request(methods.client.fs.readTextFile, {
        sessionId,
        path: readPath
      });
      parts.push(`read:${read.content}`);
    } catch (error) {
      parts.push(`read-error:${errorCodeOf(error)}`);
    }
    try {
      await ctx.client.request(methods.client.fs.writeTextFile, {
        sessionId,
        path: `${sessionCwd}/out-${n}.txt`,
        content: `written-${n}`
      });
      parts.push('write:ok');
    } catch (error) {
      parts.push(`write-error:${errorCodeOf(error)}`);
    }
    try {
      await ctx.client.request(methods.client.fs.readTextFile, {
        sessionId,
        path: resolve(sessionCwd, '../sibling-marker.txt')
      });
      parts.push('sibling:unexpected-success');
    } catch (error) {
      parts.push(`sibling:${errorCodeOf(error)}`);
    }
    await emit(`fs:${n}|${parts.join('|')}`);
    return { stopReason: 'end_turn' };
  }
  if (flag('--terminal-use')) {
    // Host terminal capability: create/wait/output in turn 1; in turn 2 the
    // TURN-1 terminal id must be refused (per-turn handles) while a fresh
    // create/release succeeds.
    const parts = [];
    if (n === 1) {
      try {
        const created = await ctx.client.request(methods.client.terminal.create, {
          sessionId,
          command: '/bin/echo',
          args: ['term-hello']
        });
        firstTerminalId = created.terminalId;
        parts.push(`created:${created.terminalId}`);
        const waited = await ctx.client.request(methods.client.terminal.waitForExit, {
          sessionId,
          terminalId: created.terminalId
        });
        parts.push(`exit:${waited.exitCode}`);
        const output = await ctx.client.request(methods.client.terminal.output, {
          sessionId,
          terminalId: created.terminalId
        });
        parts.push(`out:${output.output.trim()}`);
      } catch (error) {
        parts.push(`t1-error:${errorCodeOf(error)}`);
      }
    } else {
      try {
        await ctx.client.request(methods.client.terminal.output, {
          sessionId,
          terminalId: firstTerminalId ?? 'never-created'
        });
        parts.push('stale:unexpected-success');
      } catch (error) {
        parts.push(`stale:${errorCodeOf(error)}`);
      }
      try {
        const fresh = await ctx.client.request(methods.client.terminal.create, {
          sessionId,
          command: '/bin/echo',
          args: ['term-two']
        });
        await ctx.client.request(methods.client.terminal.release, {
          sessionId,
          terminalId: fresh.terminalId
        });
        parts.push('fresh-release:ok');
      } catch (error) {
        parts.push(`t2-error:${errorCodeOf(error)}`);
      }
    }
    await emit(`term:${n}|${parts.join('|')}`);
    return { stopReason: 'end_turn' };
  }
  if (flag('--hang')) {
    await emit('hanging: no response will ever come');
    await sleep(60_000);
    return { stopReason: 'end_turn' };
  }
  if (text.startsWith('permission:')) {
    let outcome;
    try {
      const response = await ctx.client.request(
        methods.client.session.requestPermission,
        {
          sessionId,
          toolCall: { toolCallId: `fixture-tool-${n}`, title: `fixture tool ${n}`, kind: 'other' },
          options: [
            { optionId: `allow-${n}`, kind: 'allow_once', name: 'Allow once' },
            { optionId: `reject-${n}`, kind: 'reject_once', name: 'Reject once' }
          ]
        },
        { cancellationSignal: ctx.signal }
      );
      outcome = response.outcome;
    } catch {
      return { stopReason: 'cancelled' };
    }
    if (outcome.outcome === 'selected' && outcome.optionId === `allow-${n}`) {
      await emit(`granted-${n}`);
      return { stopReason: 'end_turn' };
    }
    if (outcome.outcome === 'selected') {
      await emit(`rejected-${n}`);
      return { stopReason: 'refusal' };
    }
    return { stopReason: 'cancelled' };
  }
  if (delayMs > 0) {
    for (let i = 1; i <= 5; i += 1) {
      await emit(`chunk-${i}`);
      await sleep(delayMs);
    }
  }
  // Short cancel-watching window: normal turns answer fast; the cancel test
  // delivers session/cancel immediately after the prompt, well inside this.
  for (let elapsed = 0; elapsed < 250 && !canceled; elapsed += 25) await sleep(25);
  if (canceled) return { stopReason: 'cancelled' };
  await emit(`echo:${n}:${text}`);
  return { stopReason: 'end_turn' };
});

const stream = ndJsonStream(
  new WritableStream({
    write(chunk) {
      process.stdout.write(chunk);
    }
  }),
  new ReadableStream({
    start(controller) {
      process.stdin.on('data', (chunk) => controller.enqueue(chunk));
      process.stdin.on('end', () => controller.close());
      process.stdin.on('error', (error) => controller.error(error));
    }
  })
);
app.connect(stream);
