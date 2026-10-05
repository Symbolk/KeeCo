#!/usr/bin/env node
/**
 * US14 X-series benchmarks (acceptance matrix §9) against the live drill
 * server (.local/us14-drill.yaml → 127.0.0.1:4313, local keeco_us14_drill DB,
 * echo model adapter — the hot path makes NO model network calls).
 *
 *   node scripts/us14/us14-bench.mjs x01 --base http://127.0.0.1:4313 \
 *     --email you@example.com --password '…' [--out runtime/evidence/us14-x01.json]
 *   …same for x02 / x03 / x04
 *
 * Evidence discipline: PASS/FAIL lines are grep-able like the migration-drill
 * log; raw samples land in --out. X03 spawns and SIGKILLs a real second
 * worker (true process exit) and measures convergence after the crash — run
 * it only when the API process is up and the machine is otherwise quiet.
 * X05/X06 (host-level HA) are deliberately NOT here: 未验收 without the
 * infrastructure.
 */
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const command = args.shift();
const opt = (name, fallback = undefined) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = opt('base', 'http://127.0.0.1:4313').replace(/\/$/, '');
const EMAIL = opt('email');
const PASSWORD = opt('password');
const OUT = opt('out');

if (!command || !EMAIL || !PASSWORD) {
  console.error(
    'usage: us14-bench.mjs x01|x02|x03|x04 --email E --password P [--base URL] [--out FILE]'
  );
  process.exit(2);
}

const p = (label, value) =>
  console.log(
    `  ${value ? 'PASS' : 'FAIL'} ${label} = ${typeof value === 'boolean' ? String(value) : JSON.stringify(value)}`
  );

let cookie = '';
async function api(path, init = {}) {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      // Fastify rejects an empty body declared as JSON; only content-type when
      // a body actually travels (bodyless POSTs like session-drafts).
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(init.headers ?? {})
    }
  });
  const body = await response.json().catch(() => null);
  return { response, body, ms: performance.now() - started };
}

async function login() {
  const response = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  });
  if (!response.ok) throw new Error(`login failed ${response.status}`);
  const raw = response.headers.get('set-cookie') ?? '';
  cookie = raw.split(';')[0] ?? '';
  if (!cookie) throw new Error('login returned no session cookie');
}

/** One draft+submit pair = one fresh session (the T1 one-send invariant). */
async function newSession(text) {
  const draft = await api('/api/v1/session-drafts', { method: 'POST' });
  if (draft.response.status !== 201) throw new Error(`draft ${draft.response.status}`);
  const submit = await api('/api/v1/session-inputs', {
    method: 'POST',
    body: JSON.stringify({ submissionToken: draft.body.submissionToken, text, kind: 'advance' })
  });
  if (!submit.response.ok)
    throw new Error(`submit ${submit.response.status} ${JSON.stringify(submit.body)}`);
  return { sessionId: submit.body.sessionId, inputId: submit.body.inputId, submit };
}

async function submitInput(sessionId, text, nth) {
  const draft = await api('/api/v1/session-drafts', { method: 'POST' });
  if (draft.response.status !== 201) throw new Error(`draft ${draft.response.status}`);
  return api('/api/v1/session-inputs', {
    method: 'POST',
    body: JSON.stringify({
      submissionToken: draft.body.submissionToken,
      text,
      sessionId,
      // First send advances the (possibly empty) session; follow-ups queue
      // honestly behind any live root run instead of racing the mainline.
      kind: nth === 0 ? 'advance' : 'queue'
    })
  });
}

/** Open one SSE tail; resolves when the first frame (or heartbeat) arrives. */
function openTail(sessionId, cursor) {
  const controller = new AbortController();
  const firstFrame = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tail timeout')), 20_000);
    (async () => {
      const response = await fetch(
        `${BASE}/api/v1/sessions/${sessionId}/events?stream=1${cursor !== undefined ? `&cursor=${cursor}` : ''}`,
        {
          signal: controller.signal,
          headers: { accept: 'text/event-stream', cookie, origin: BASE }
        }
      );
      if (!response.ok || !response.body) throw new Error(`tail ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.includes('\n\n')) {
          clearTimeout(timer);
          resolve({ response, firstMs: performance.now(), controller });
          return;
        }
      }
      clearTimeout(timer);
      reject(new Error('tail closed before a frame'));
    })().catch((error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return { firstFrame, controller };
}

const quantile = (samples, q) => {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
};
const stats = (samples) => ({
  n: samples.length,
  p50: Math.round(quantile(samples, 0.5)),
  p95: Math.round(quantile(samples, 0.95)),
  p99: Math.round(quantile(samples, 0.99)),
  max: Math.round(Math.max(...samples))
});

async function pool(n, concurrency, worker) {
  let next = 0;
  const errors = [];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (;;) {
        const i = next++;
        if (i >= n) return;
        try {
          await worker(i);
        } catch (error) {
          errors.push(`${i}: ${error.message}`);
        }
      }
    })
  );
  return errors;
}

// ---- X01: 50 sessions, 100 tails, 16-way concurrent submissions -----------------------
async function x01() {
  await login();
  console.log('===== X01: 50 sessions / 100 event connections / 16 concurrent calls =====');
  const sessions = [];
  const createErrors = await pool(50, 8, async (i) => {
    const created = await newSession(`x01 session ${i}`);
    sessions[i] = created;
  });
  p('50 sessions created', createErrors.length === 0 && sessions.filter(Boolean).length === 50);

  const tails = [];
  const tailErrors = await pool(100, 10, async (i) => {
    const tail = openTail(sessions[i % 50].sessionId, undefined);
    await tail.firstFrame;
    tails[i] = tail;
  });
  p(
    '100 event connections established (first frame each)',
    tailErrors.length === 0 && tails.filter(Boolean).length === 100
  );

  const acks = [];
  const submitErrors = await pool(160, 16, async (i) => {
    const result = await submitInput(sessions[i % 50].sessionId, `x01 load ${i}`, i < 50 ? 0 : 1);
    if (!result.response.ok)
      throw new Error(`ack ${result.response.status} ${JSON.stringify(result.body)}`);
    acks.push(result.ms);
  });
  p('160 submissions all ACKed 2xx', submitErrors.length === 0 && acks.length === 160);
  const s = stats(acks);
  p('accept ACK latency (ms p50/p95/p99/max)', `${s.p50}/${s.p95}/${s.p99}/${s.max}`);
  p('X01 target ACK p95≤500ms', s.p95 <= 500);

  // Durability spot check: acknowledged inputs must appear in the event log.
  let found = 0;
  for (const session of sessions.slice(0, 10)) {
    const page = await api(`/api/v1/sessions/${session.sessionId}/events?limit=100`);
    const text = JSON.stringify(page.body);
    if (text.includes(session.inputId)) found++;
  }
  p('sampled 10 sessions show their ACKed input in the event log', found === 10);
  for (const tail of tails) tail.controller.abort();
  return { acks: stats(acks), createErrors, tailErrors, submitErrors };
}

// ---- X02: durable control ACK + stop propagation ≤1s ---------------------------------
async function x02() {
  await login();
  console.log('===== X02: control durable ACK + stop propagation target 1s =====');
  const sessions = [];
  await pool(10, 5, async (i) => {
    sessions[i] = await newSession(`x02 control ${i}`);
  });
  const acks = [];
  const propagation = [];
  const errors = await pool(10, 5, async (i) => {
    const { sessionId } = sessions[i];
    const ack = await api(`/api/v1/sessions/${sessionId}/controls`, {
      method: 'POST',
      body: JSON.stringify({ controlToken: `x02-stop-${i}`, action: 'stop' })
    });
    if (!ack.response.ok)
      throw new Error(`control ${ack.response.status} ${JSON.stringify(ack.body)}`);
    acks.push(ack.ms);
    const killFrom = performance.now();
    for (;;) {
      const detail = await api(`/api/v1/sessions/${sessionId}`);
      const state = detail.body?.session ?? {};
      const stopping = state.dispatchPaused === true || (detail.body?.liveRun ?? null) === null;
      if (stopping) {
        propagation.push(performance.now() - killFrom);
        return;
      }
      if (performance.now() - killFrom > 10_000) throw new Error('propagation not observed in 10s');
      await new Promise((r) => setTimeout(r, 50));
    }
  });
  p('10 stop controls all ACKed', errors.length === 0 && acks.length === 10);
  const a = stats(acks);
  p('control ACK latency (ms p50/p95/max)', `${a.p50}/${a.p95}/${a.max}`);
  p('X02 target control ACK p95≤500ms', a.p95 <= 500);
  const pr = stats(propagation);
  p('stop propagation to observable state (ms p50/p95/max)', `${pr.p50}/${pr.p95}/${pr.max}`);
  p('X02 target stop propagation ≤1s (p95)', pr.p95 <= 1000);
  return { acks: a, propagation: pr, errors };
}

// ---- X03: crash recovery with a second worker (real process exit) --------------------
async function x03() {
  await login();
  console.log('===== X03: crash recovery p95≤45s (≥2 workers, real exit) =====');
  const workerCfg = opt('worker-config', '.local/us14-drill.yaml');
  const worker = spawn(
    process.execPath,
    ['apps/cli/dist/index.js', 'worker', '--config', workerCfg],
    {
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  worker.stderr.on('data', () => {});
  await new Promise((r) => setTimeout(r, 2500));
  p('second worker spawned (pid)', worker.pid);

  const sessions = [];
  await pool(20, 10, async (i) => {
    sessions[i] = await newSession(`x03 crash ${i}`);
  });
  const burst = [];
  await pool(60, 16, async (i) => {
    const result = await submitInput(sessions[i % 20].sessionId, `x03 burst ${i}`, i < 20 ? 0 : 1);
    if (!result.response.ok) throw new Error(`ack ${result.response.status}`);
    burst.push({ sessionId: sessions[i % 20].sessionId });
  });
  p('60-run burst ACKed', burst.length === 60);

  // Give the workers a moment to lease in-flight attempts, then hard-kill the
  // second worker: whatever it held must converge through the API dispatcher.
  await new Promise((r) => setTimeout(r, 1500));
  const killedAt = performance.now();
  worker.kill('SIGKILL');
  const exited = await new Promise((resolve) => worker.once('exit', () => resolve(true)));
  p('second worker exited (real SIGKILL)', exited);

  const recovery = [];
  const pending = sessions.map((s) => s.sessionId);
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    for (const sessionId of [...pending]) {
      const detail = await api(`/api/v1/sessions/${sessionId}`);
      const inputs = detail.body?.inputs ?? [];
      const busy =
        detail.body?.liveRun != null ||
        inputs.some((input) => ['queued', 'runtime_received'].includes(input.status));
      if (!busy) {
        recovery.push(performance.now() - killedAt);
        pending.splice(pending.indexOf(sessionId), 1);
      }
    }
    if (pending.length === 0) break;
    if (performance.now() - killedAt > 180_000) break;
  }
  const r = stats(recovery);
  p('all 20 sessions converged after crash', recovery.length === 20);
  p('recovery time (ms p50/p95/max)', `${r.p50}/${r.p95}/${r.max}`);
  p('X03 target recovery p95≤45s', r.p95 !== null && r.p95 <= 45_000);
  // unknown never counts as auto-complete: converged inputs must be terminal,
  // never left claiming 'runtime_received' while marked done.
  let terminal = 0;
  for (const s of sessions) {
    const detail = await api(`/api/v1/sessions/${s.sessionId}`);
    if (
      (detail.body?.inputs ?? []).every(
        (input) => !['queued', 'runtime_received'].includes(input.status)
      )
    )
      terminal++;
  }
  p('every input terminal (no unknown-as-done)', terminal === 20);
  return { recovery: r, converged: recovery.length, terminal };
}

// ---- X04: reconnect to committed watermark + long-history first paint ----------------
async function x04() {
  await login();
  console.log(
    '===== X04: reconnect to committed watermark p95≤3s; long history first paint ≤2s ====='
  );
  const sessions = [];
  await pool(6, 6, async (i) => {
    sessions[i] = await newSession(`x04 reconnect ${i}`);
  });
  // Continuous background flow so a reconnect always has fresh frames.
  const flow = pool(60, 6, async (i) => {
    await submitInput(sessions[i % 6].sessionId, `x04 flow ${i}`, 1);
  });

  const reconnect = [];
  for (const { sessionId } of sessions) {
    const page = await api(`/api/v1/sessions/${sessionId}/events?limit=1`);
    const events = page.body?.events ?? [];
    const watermark = events.length ? String(events[events.length - 1].seq) : undefined;
    const started = performance.now();
    const tail = openTail(sessionId, watermark);
    await tail.firstFrame;
    reconnect.push(performance.now() - started);
    tail.controller.abort();
  }
  await flow;
  const rc = stats(reconnect);
  p('reconnect-to-watermark latency (ms p50/p95/max)', `${rc.p50}/${rc.p95}/${rc.max}`);
  p('X04 target reconnect p95≤3s', rc.p95 <= 3000);

  // Long history: one session, ~400 additional inputs, then first paint.
  const long = await newSession('x04 long history');
  await pool(400, 12, async (i) => {
    const result = await submitInput(long.sessionId, `x04 history ${i}`, 1);
    if (!result.response.ok) throw new Error(`ack ${result.response.status}`);
  });
  const paints = [];
  for (let i = 0; i < 10; i++) {
    const started = performance.now();
    const detail = await api(`/api/v1/sessions/${long.sessionId}`);
    const events = await api(`/api/v1/sessions/${long.sessionId}/events?limit=100`);
    if (!detail.response.ok || !events.response.ok) throw new Error('first paint request failed');
    paints.push(performance.now() - started);
  }
  const fp = stats(paints);
  p('long-history first paint (ms p50/p95/max)', `${fp.p50}/${fp.p95}/${fp.max}`);
  p('X04 target long-history first paint ≤2s (p95)', fp.p95 <= 2000);
  return { reconnect: rc, firstPaint: fp };
}

const runners = { x01, x02, x03, x04 };
try {
  const result = await runners[command]();
  if (OUT)
    writeFileSync(
      OUT,
      `${JSON.stringify({ command, base: BASE, at: new Date().toISOString(), result }, null, 2)}\n`
    );
  console.log(`===== X ${command.toUpperCase()} DONE =====`);
} catch (error) {
  console.error(`BENCH ERROR (${command}): ${error.message}`);
  process.exit(1);
}
