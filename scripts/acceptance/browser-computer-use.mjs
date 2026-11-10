// WP07 slice C — Browser-use P1 integration acceptance.
//
//
// Isolated end-to-end verification of the server-side P1 chain: real API
// composition (config.browserUse → PlaywrightProvider → BrowserUseService →
// frame source → human/control/client ports), the execution plane driving a
// deterministic openai.chat stand-in through personal providers, real pinned
// Chromium against a loopback-only synthetic site, and the interaction HTTP
// surface for takeover/handback/stop/view. Nothing here touches the shared
// development database: the run creates a throwaway schema and drops it on
// every exit path, and Chromium profiles live under a temp launch root that
// is removed after an orphan-process check.
//
// Manifest schema (written to <manifest-dir>/browser-computer-use-<ts>.json):
//   {
//     schema: 'browser-computer-use-acceptance/1',
//     at: ISO-8601, mode: 'in-process' | 'kill-check',
//     scenarios: [{ id: string, status: 'pass' | 'fail', detail?: object,
//                   error?: string }],
//     boundaries: string[],          // honest limits, never silently skipped
//     cleanup: { schemaDropped: boolean, dirsRemoved: boolean,
//                orphanChromium: number }   // after SIGKILL in kill-check
//   }
//
// Usage:
//   node scripts/acceptance/browser-computer-use.mjs [--manifest-dir DIR]
//   node scripts/acceptance/browser-computer-use.mjs --kill-check   # SIGKILL orphan probe
//
// Requires .local/test-database.yaml (dedicated TEST database) and the
// pinned Playwright Chromium build. A09 mid-flight crash replay is covered
// component-level by tests/interaction/recovery.test.ts; the kill-check mode
// here covers the §21 strong-kill orphan verification instead.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { chromium } from 'playwright';
import { buildApp } from '../../apps/api/dist/app.js';

const killCheck = process.argv.includes('--kill-check');
const manifestIndex = process.argv.indexOf('--manifest-dir');
const manifestDir =
  manifestIndex >= 0 &&
  process.argv[manifestIndex + 1] &&
  !process.argv[manifestIndex + 1].startsWith('--')
    ? process.argv[manifestIndex + 1]
    : '.local/acceptance';
if (!existsSync(chromium.executablePath()))
  throw Error('Pinned Playwright Chromium is not installed; this acceptance never skips silently');
const { fetch, setTimeout } = globalThis;
const schema = 'browser_cu_' + randomBytes(8).toString('hex');
const root = mkdtempSync(resolve(tmpdir(), 'keeco-browser-cu-'));
const launchRoot = resolve(root, 'launch');
const artifactsDir = resolve(root, 'artifacts');
mkdirSync(launchRoot);
mkdirSync(artifactsDir);
const port = 4330;
const proxyToken = randomBytes(32).toString('hex');

// ---- synthetic site (loopback only; mirrors the WP05 test fixture) ----------
const DOWNLOAD_BODY = 'KeeCo WP05 download staging verification\n'.repeat(96);
const DOWNLOAD_SHA256 = createHash('sha256').update(DOWNLOAD_BODY).digest('hex');
const SITE_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>KeeCo WP07 acceptance site</title></head><body>
<form id="form">
<label for="name">姓名</label><input id="name" name="name" type="text">
<button type="button" id="submit" onclick="document.getElementById('status').textContent='submitted'">提交</button>
</form>
<div id="status">idle</div>
<a id="download-link" href="/download">download report</a>
</body></html>`;
const site = createServer((request, response) => {
  const url = request.url ?? '/';
  if (url === '/' || url.startsWith('/?')) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(SITE_HTML);
  } else if (url === '/download') {
    response.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': 'attachment; filename="keeco-wp07-report.txt"'
    });
    response.end(DOWNLOAD_BODY);
  } else {
    response.writeHead(404);
    response.end('not found');
  }
});
await new Promise((done) => site.listen(0, '127.0.0.1', done));
const siteUrl = 'http://127.0.0.1:' + site.address().port;

// ---- deterministic openai.chat stand-in --------------------------------------
// Plans are keyed by the exact text of the turn's user message; steps advance
// by counting tool results after that message. Evidence (parsed tool results)
// is captured per turn for the script's assertions — the stand-in never
// fabricates facts, it only replays what the real tools reported.
const evidence = {};
let modelRequests = 0;
const wireName = (id) => id.replace(/[^a-zA-Z0-9_-]/g, '_');

function messagesAfterLastUser(body) {
  const messages = body.messages ?? [];
  let last = 0;
  for (let i = 0; i < messages.length; i++) if (messages[i].role === 'user') last = i + 1;
  return messages.slice(last);
}
function lastUserText(body) {
  const messages = body.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== 'user') continue;
    const content = messages[i].content;
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n')
          : '';
    return planKey(text);
  }
  return '';
}
/**
 * The real session transcript wraps user turns in a `<conversation>` block
 * (`<conversation>\nUser: <text>\n</conversation>`); the plans key on the bare
 * turn text, so strip the wrapper and keep the LAST User line.
 */
function planKey(text) {
  if (!text.includes('<conversation>')) return text.trim();
  let key = '';
  for (const line of text.split('\n')) {
    const match = /^User:\s?(.*)$/.exec(line.trim());
    if (match) key = match[1].trim();
  }
  return key;
}
/** Tool-role content may be a plain string or OpenAI content-part array. */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content
      .filter((part) => part?.type === 'text')
      .map((part) => part.text)
      .join('\n');
  return '';
}
function parsedResults(body) {
  const names = new Map(
    body.messages.flatMap((m) => (m.tool_calls ?? []).map((c) => [c.id, c.function?.name]))
  );
  return messagesAfterLastUser(body)
    .filter(
      (message) =>
        message.role === 'tool' && names.get(message.tool_call_id) !== 'agent_capabilities'
    )
    .map((message) => {
      const raw = contentText(message.content);
      try {
        return { raw, parsed: JSON.parse(raw) };
      } catch {
        return { raw, parsed: null };
      }
    });
}
/** browser.read results render as a plain-text snapshot (YAML-ish) on the
 *  legacy-ledger dispatch path and as JSON on the harness tool bridge —
 *  assert on whichever form the live run produced. */
function resultCarries(result, needle) {
  return (
    (typeof result.parsed?.text === 'string' && result.parsed.text.includes(needle)) ||
    result.raw.includes(needle)
  );
}
let lastObs = null;
let lastTurnKey = '';
let lastBody = null;
function findObservation(results) {
  for (let i = results.length - 1; i >= 0; i--) {
    const candidate = results[i].parsed?.observation ?? results[i].parsed;
    if (candidate && Array.isArray(candidate.parts) && candidate.observationId) return candidate;
  }
  // Cross-turn memory: a real agent acts on the observation it holds from an
  // EARLIER turn (e.g. during human control the input is refused before any
  // re-observation could happen) — the stand-in keeps the last observation it
  // saw, exactly like the model would.
  if (lastObs) return lastObs;
  throw Error(
    'no observation in prior tool results — the real tool loop is not feeding this turn (roles=' +
      JSON.stringify(
        results.map((entry) => ({
          rawHead: entry.raw.slice(0, 200),
          parsed: entry.parsed === null ? null : Object.keys(entry.parsed)
        }))
      )
  );
}
function rememberObservations(results) {
  for (const result of results) {
    const candidate = result.parsed?.observation ?? result.parsed;
    if (candidate && Array.isArray(candidate.parts) && candidate.observationId) lastObs = candidate;
  }
}
function nodeTarget(results, role, name) {
  const observation = findObservation(results);
  for (const part of observation.parts) {
    if (part.mode !== 'dom') continue;
    for (const node of part.nodes ?? [])
      if (node.role === role && node.name === name)
        return {
          observationId: observation.observationId,
          targetRef: node.ref,
          revision: observation.revision
        };
  }
  throw Error(`target ${role}/${name} not found in the live observation`);
}
const setTextInput = (role, name, text) => (results) => ({
  invocationId: newEntityId(),
  action: { kind: 'set_text', target: nodeTarget(results, role, name), text, mode: 'replace' }
});
const activateInput = (role, name) => (results) => ({
  invocationId: newEntityId(),
  action: { kind: 'activate', target: nodeTarget(results, role, name) }
});
const PLANS = {
  'A03-turn1': [
    ['browser.open', { url: siteUrl + '/' }],
    ['browser.act', setTextInput('textbox', '姓名', 'keeco-a03-turn1')]
  ],
  'A03-turn2': [
    ['browser.observe', {}],
    ['browser.read', {}]
  ],
  'A-files': [
    ['browser.observe', {}],
    ['browser.act', activateInput('link', 'download report')],
    ['browser.wait', { condition: 'network_quiet', timeoutMs: 15000 }],
    ['browser.files', {}]
  ],
  'A07-turn1': [
    ['browser.open', { url: siteUrl + '/' }],
    ['browser.act', setTextInput('textbox', '姓名', 'agent-before-takeover')]
  ],
  'A07-verify-human': [['browser.read', {}]],
  'A07-busy': [
    ['browser.act', setTextInput('textbox', '姓名', 'agent-must-not-interleave')],
    ['browser.observe', {}]
  ],
  'A07-turn3': [
    ['browser.observe', {}],
    ['browser.act', setTextInput('textbox', '姓名', 'agent-after-handback')]
  ],
  'A08-turn1': [
    ['browser.open', { url: siteUrl + '/' }],
    ['browser.tabs', {}]
  ],
  'A08-after': [['browser.observe', {}]],
  'A04-B-open': [
    ['browser.open', { url: siteUrl + '/' }],
    ['browser.tabs', {}],
    ['browser.close', { reason: 'acceptance-done' }]
  ],
  'A04-B-nopointer': [['browser.observe', {}]]
};

const model = createServer((request, response) => {
  void (async () => {
    if (
      request.headers.authorization !== 'Bearer ' + proxyToken ||
      request.url !== '/v1/chat/completions'
    ) {
      response.writeHead(403);
      response.end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (Buffer.concat(chunks).byteLength > 262144 || modelRequests >= 80) {
      response.writeHead(429);
      response.end();
      return;
    }
    modelRequests += 1;
    const body = JSON.parse(Buffer.concat(chunks).toString());
    lastBody = body;
    const user = lastUserText(body);
    // Tools-less requests are auxiliary model calls (session title generation
    // carries the input text verbatim): answer with plain text and never touch
    // the per-turn evidence — only the run loop's requests are recorded.
    if (!body.tools?.length) {
      const plain = { role: 'assistant', content: (user || '会话').slice(0, 48) };
      respond(plain, 'stop', Boolean(body.stream));
      return;
    }
    let plan = PLANS[user];
    // The harness "Execution checkpoint" nudge arrives when a turn answered
    // without finalizing: re-issue the finish for the turn already in flight.
    const checkpoint = user.startsWith('Execution checkpoint');
    if (!plan && checkpoint) plan = PLANS[lastTurnKey] ?? null;
    if (!plan) throw Error('no acceptance plan for message: ' + JSON.stringify(user));
    const turnKey = checkpoint ? lastTurnKey : user;
    const results = checkpoint ? (evidence[turnKey] ?? []) : parsedResults(body);
    if (!checkpoint) {
      lastTurnKey = user;
      evidence[user] = results;
    }
    rememberObservations(results);
    const step = checkpoint ? null : plan[results.length];
    let message;
    let finishReason = 'stop';
    const finishSpec = body.tools.find((tool) => tool.function?.name === 'agent_finish');
    if (step) {
      const spec = body.tools.find((tool) => tool.function?.name === wireName(step[0]));
      if (!spec) {
        const discovery = body.tools.find((tool) => tool.function?.name === 'agent_capabilities');
        if (!discovery) throw Error('tool discovery unavailable: ' + step[0]);
        // Exercise the current production deferred-discovery contract. No
        // injected tool definitions or bypass of the real registry.
        respond(
          {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'discover-' + modelRequests,
                type: 'function',
                function: {
                  name: discovery.function.name,
                  arguments: JSON.stringify({
                    names: [...new Set([...plan.map((step) => step[0]), 'agent.finish'])]
                  })
                }
              }
            ]
          },
          'tool_calls',
          Boolean(body.stream)
        );
        return;
      }
      const args = typeof step[1] === 'function' ? step[1](results) : step[1];
      message = {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'cu-' + results.length,
            type: 'function',
            function: { name: spec.function.name, arguments: JSON.stringify(args) }
          }
        ]
      };
      finishReason = 'tool_calls';
    } else if (finishSpec) {
      // The loop finalizes through agent.finish — a plain stop would only earn
      // an "Execution checkpoint" retry. The summary quotes the last raw tool
      // content so refusal turns keep their honest trace in the conversation.
      const last = results[results.length - 1];
      message = {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'cu-finish',
            type: 'function',
            function: {
              name: 'agent_finish',
              arguments: JSON.stringify({
                status: 'completed',
                summary:
                  turnKey + ' 完成。' + (last ? ' 末次工具结果：' + last.raw.slice(0, 400) : '')
              })
            }
          }
        ]
      };
      finishReason = 'tool_calls';
    } else {
      message = { role: 'assistant', content: turnKey + ' 完成。' };
    }
    respond(message, finishReason, Boolean(body.stream));
  })().catch((error) => {
    console.error('Acceptance model stand-in failed:', error.message);
    if (process.env.ACCEPTANCE_DEBUG && lastBody)
      console.error('DEBUG body:', JSON.stringify(lastBody).slice(0, 6000));
    if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({ error: { code: 'acceptance_model_unavailable', message: error.message } })
    );
  });

  function respond(message, finishReason, stream) {
    if (stream) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        'data: ' +
          JSON.stringify({
            id: 'cu-completion',
            object: 'chat.completion.chunk',
            model: 'browser-cu-fixture',
            choices: [{ index: 0, delta: message, finish_reason: null }]
          }) +
          '\n\n'
      );
      response.write(
        'data: ' +
          JSON.stringify({
            id: 'cu-completion',
            object: 'chat.completion.chunk',
            model: 'browser-cu-fixture',
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
            usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }
          }) +
          '\n\n'
      );
      response.end('data: [DONE]\n\n');
    } else {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'cu-completion',
          model: 'browser-cu-fixture',
          choices: [{ index: 0, message, finish_reason: finishReason }],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }
        })
      );
    }
  }
});
await new Promise((done) => model.listen(0, '127.0.0.1', done));
const modelUrl = 'http://127.0.0.1:' + model.address().port + '/v1';

// ---- process bookkeeping -----------------------------------------------------
const results = [];
const boundaries = [];
const orphans = [];
let pool, app, closing, child;
let cleanup = { schemaDropped: false, dirsRemoved: false, orphanChromium: 0 };

async function record(id, fn) {
  try {
    const detail = await fn();
    results.push({ id, status: 'pass', ...(detail ?? {}) });
  } catch (error) {
    results.push({ id, status: 'fail', error: error.message });
  }
}
function expect(condition, message) {
  if (!condition) throw Error(message);
}
function chromiumPids() {
  try {
    return execFileSync('pgrep', ['-f', launchRoot], { encoding: 'utf8' })
      .split('\n')
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return []; // pgrep exits 1 when nothing matches — that is the passing case
  }
}
async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        await new Promise((done) => child.once('exit', done));
      }
      await app?.close();
    } finally {
      // Orphan check BEFORE the launch root is removed: any Chromium still
      // quoting the profile path is a leak this run must report (§21).
      const leaked = chromiumPids();
      cleanup.orphanChromium = leaked.length;
      for (const pid of leaked) {
        orphans.push(pid);
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          /* already gone */
        }
      }
      try {
        if (pool) await pool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
        cleanup.schemaDropped = true;
      } finally {
        await pool?.end();
        model.closeAllConnections();
        if (model.listening) await new Promise((done) => model.close(done));
        if (site.listening) await new Promise((done) => site.close(done));
        try {
          rmSync(root, { recursive: true, force: true });
          cleanup.dirsRemoved = true;
        } catch {
          /* reported via dirsRemoved */
        }
      }
    }
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));

// ---- shared HTTP driver (works against inject in-process and fetch remote) ---
function cookieOf(response) {
  const raw = response.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  expect(typeof first === 'string' && first, 'response carried no session cookie');
  return first.split(';')[0];
}
function clientFor(appOrUrl) {
  const inject = async (method, url, { cookie, payload } = {}) => {
    if (typeof appOrUrl === 'string') {
      const response = await fetch(appOrUrl + url, {
        method,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(payload === undefined ? {} : { 'content-type': 'application/json' })
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        signal: AbortSignal.timeout(30000)
      });
      const body = await response.text();
      return {
        statusCode: response.status,
        headers: { 'set-cookie': response.headers.getSetCookie() },
        body,
        json: () => JSON.parse(body)
      };
    }
    return appOrUrl.inject({
      method,
      url,
      headers: { ...(cookie ? { cookie } : {}) },
      ...(payload === undefined ? {} : { payload })
    });
  };
  return {
    inject,
    register: async (email, password, displayName) => {
      const response = await inject('POST', '/api/v1/auth/register', {
        payload: { email, password, displayName }
      });
      expect(response.statusCode === 201, 'registration failed: ' + response.body);
      const cookie = cookieOf(response);
      const catalog = await inject('GET', '/api/v1/account/capability-authorizations', { cookie });
      for (const capability of catalog
        .json()
        .capabilities.filter(
          (c) =>
            c.registered &&
            (c.id.startsWith('browser.') || ['agent.capabilities', 'agent.finish'].includes(c.id))
        )) {
        const allowed = await inject('POST', '/api/v1/account/capability-settings', {
          cookie,
          payload: {
            capability: capability.id,
            enabled: true,
            revision: capability.settingsRevision
          }
        });
        expect(
          allowed.statusCode === 200,
          'isolated browser authorization failed: ' + allowed.body
        );
      }
      return cookie;
    },
    login: async (email, password) => {
      const response = await inject('POST', '/api/v1/auth/login', { payload: { email, password } });
      expect(response.statusCode === 200, 'login failed: ' + response.body);
      return cookieOf(response);
    },
    provider: async (cookie, key) => {
      const response = await inject('POST', '/api/v1/model-providers?scope=own', {
        cookie,
        payload: { providerKey: key, name: key, baseUrl: modelUrl, apiKey: proxyToken }
      });
      expect(response.statusCode < 300, 'provider create failed: ' + response.body);
      return response.json().data;
    }
  };
}

async function settle(http, cookie, sessionId, runPrefix) {
  for (let attempt = 0; attempt < 150; attempt++) {
    await new Promise((done) => setTimeout(done, 1000));
    const runs = await pool.query(
      'SELECT id, status, failure FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC',
      [sessionId]
    );
    for (const run of runs.rows) {
      const { approvals } = await (
        await http.inject('GET', '/api/v1/runs/' + run.id + '/approvals', { cookie })
      ).json();
      expect(
        !approvals.some((item) => item.actionable),
        'capability was already authorized but asked again'
      );
    }
    const view = await (
      await http.inject('GET', '/api/v1/sessions/' + sessionId, { cookie })
    ).json();
    if (view.liveRun || view.inputs.some((input) => input.status === 'queued')) continue;
    // The view may settle AFTER the first ledger read above. Re-read the
    // authoritative status before comparing it with the now-settled view.
    const settled = await pool.query(
      'SELECT id,status,failure FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC',
      [sessionId]
    );
    if (settled.rows.some((run) => ['pending', 'running', 'canceling'].includes(run.status)))
      continue;
    const failed = settled.rows.find((run) => run.status === 'failed');
    if (failed) throw Error(runPrefix + ' run failed: ' + JSON.stringify(failed.failure));
    const settledRun = settled.rows[0];
    expect(
      settledRun && ['succeeded'].includes(settledRun.status),
      runPrefix + ' run did not succeed: ' + JSON.stringify(settledRun)
    );
    return settledRun;
  }
  throw Error(runPrefix + ' run never settled');
}

async function submitTurn(http, cookie, providerId, text, sessionId) {
  const draft = await http.inject('POST', '/api/v1/session-drafts', { cookie, payload: {} });
  expect(draft.statusCode === 201, 'draft failed: ' + draft.body);
  const submitted = await http.inject('POST', '/api/v1/session-inputs', {
    cookie,
    payload: {
      submissionToken: draft.json().submissionToken,
      ...(sessionId ? { sessionId } : {}),
      kind: 'advance',
      text,
      modelId: 'personal/' + providerId + '/browser-cu-fixture'
    }
  });
  expect(submitted.statusCode === 202, 'submit failed: ' + submitted.body);
  const id = submitted.json().sessionId;
  const run = await settle(http, cookie, id, text);
  return { sessionId: id, runId: run.id, results: evidence[text] ?? [] };
}

async function interaction(http, cookie, method, suffix, payload) {
  return http.inject(method, '/api/v1/interactions/' + suffix, {
    cookie,
    ...(payload === undefined ? {} : { payload })
  });
}

// ---- scenario suite (default mode) -------------------------------------------
async function scenarios(http) {
  const cookieA = await http.register(
    'browser-cu-a@example.test',
    'Browser-cu-A-123456',
    '浏览器验收A'
  );
  const cookieA2 = await http.login('browser-cu-a@example.test', 'Browser-cu-A-123456');
  const cookieB = await http.register(
    'browser-cu-b@example.test',
    'Browser-cu-B-123456',
    '浏览器验收B'
  );
  const providerA = await http.provider(cookieA, 'browser-cu-a');
  const providerB = await http.provider(cookieB, 'browser-cu-b');

  // A03 — cross-turn continuity inside one session.
  let s1, turn1, turn2;
  await record('A03', () => {
    return (async () => {
      turn1 = await submitTurn(http, cookieA, providerA.id, 'A03-turn1', undefined);
      s1 = turn1.sessionId;
      const opened = turn1.results[0].parsed;
      expect(
        opened.opened === true,
        'browser.open did not report opened: ' + turn1.results[0].raw.slice(0, 200)
      );
      turn2 = await submitTurn(http, cookieA, providerA.id, 'A03-turn2', s1);
      const observed = turn2.results[0].parsed?.observation ?? turn2.results[0].parsed;
      expect(
        observed && Array.isArray(observed.parts),
        'turn-2 observe failed: ' + turn2.results[0].raw.slice(0, 200)
      );
      const read = turn2.results[1];
      expect(
        resultCarries(read, 'keeco-a03-turn1'),
        'turn-2 read did not carry turn-1 text: ' + read.raw.slice(0, 200)
      );
      return { resourceId: opened.resourceId, turn2ObservationId: observed.observationId };
    })();
  });
  const resource1 = turn1?.results?.[0]?.parsed?.resourceId;
  await record('unified-browser-authorization', async () => {
    const center = await http.inject('GET', '/api/v1/account/capability-authorizations', {
      cookie: cookieA
    });
    const current = center.json().capabilities.find((c) => c.id === 'browser.open');
    expect(current.enabled, 'allowed browser missing from authorization center');
    const revoke = await http.inject('POST', '/api/v1/account/capability-settings', {
      cookie: cookieA,
      payload: { capability: 'browser.open', enabled: false, revision: current.settingsRevision }
    });
    expect(revoke.statusCode === 200, 'browser revoke failed: ' + revoke.body);
    const after = await http.inject('GET', '/api/v1/account/capability-authorizations', {
      cookie: cookieA
    });
    expect(
      !after.json().capabilities.find((c) => c.id === 'browser.open').enabled,
      'browser remained allowed after off'
    );
    const restored = await http.inject('POST', '/api/v1/account/capability-settings', {
      cookie: cookieA,
      payload: { capability: 'browser.open', enabled: true, revision: revoke.json().revision }
    });
    expect(restored.statusCode === 200, 'browser authorization restore failed');
    return {
      switchAuthorizes: true,
      noDuplicateApprovals: true,
      visibleInCenter: true,
      revoked: true
    };
  });

  // Listing probe (real-model failure forensics): does the owner-facing
  // /resources surface list a live resource whose row the DB proves exists?
  // Records the observation without asserting presence — the manifest carries
  // listed vs DB truth (status + owner) for the real-model diagnosis.
  await record('A-listing', () => {
    return (async () => {
      expect(resource1, 'A03 must pass first');
      const listed = await interaction(http, cookieA, 'GET', 'resources');
      expect(listed.statusCode === 200, 'resource list failed: ' + listed.body);
      const rows = (
        await pool.query(
          'SELECT id, kind, status, owner_account_id FROM interaction_resources WHERE id=$1',
          [resource1]
        )
      ).rows;
      const account = (
        await pool.query(
          `SELECT m.account_id FROM identity_account_memberships m
           JOIN identity_users u ON u.id = m.user_id
           WHERE u.email='browser-cu-a@example.test'`
        )
      ).rows;
      return {
        listed: listed.json().resources,
        dbResource: rows[0] ?? null,
        principalAccount: account[0]?.account_id ?? null
      };
    })();
  });

  // File delivery — click download link, wait, collect into owner attachments.
  await record('A-files', () => {
    return (async () => {
      expect(resource1, 'A03 must pass first');
      const files = await submitTurn(http, cookieA, providerA.id, 'A-files', s1);
      const delivered = files.results[3].parsed?.deliveries?.[0];
      expect(
        delivered && delivered.outcome === 'delivered' && delivered.attachmentId,
        'browser.files reported no delivery: ' + files.results[3].raw.slice(0, 300)
      );
      expect(
        delivered.filename === 'keeco-wp07-report.txt',
        'delivery filename mismatch: ' + delivered.filename
      );
      expect(
        String(delivered.digest).endsWith(DOWNLOAD_SHA256),
        'delivery digest mismatch — bytes not the site download'
      );
      const row = await pool.query(
        `SELECT a.size_bytes, a.digest, a.created_by FROM artifacts a WHERE a.id = $1`,
        [delivered.attachmentId]
      );
      expect(row.rows.length === 1, 'delivered attachment missing from the artifact plane');
      // accountId 边界: the interaction domain keys owners by ACCOUNT id; the
      // artifact plane is user-scoped, and the attachment port converts account
      // → canonical owner user at its one explicit compat boundary. So the
      // delivered artifact's created_by must be a USER of the resource's owner
      // account (A11: cross-account can never match), not the account id itself.
      const owner = await pool.query(
        `SELECT m.user_id AS owner_user_id
         FROM interaction_resources r
         JOIN identity_account_memberships m ON m.account_id = r.owner_account_id
         WHERE r.id=$1`,
        [resource1]
      );
      expect(
        owner.rows.some((member) => member.owner_user_id === row.rows[0].created_by),
        'delivered attachment not attributed to a user of the owner account: ' +
          row.rows[0].created_by +
          ' vs members ' +
          JSON.stringify(owner.rows)
      );
      return { attachmentId: delivered.attachmentId, digestMatches: true };
    })();
  });

  // A25 — same account, two client sessions, view negotiation only; no new runs.
  await record('A25', () => {
    return (async () => {
      expect(resource1, 'A03 must pass first');
      const before = await pool.query(
        'SELECT count(*)::int AS n FROM agent_runs WHERE session_id=$1',
        [s1]
      );
      const presentation = {
        pointer: true,
        keyboard: true,
        touch: false,
        viewport: { width: 1280, height: 800 },
        rendersImages: true
      };
      const web = await interaction(http, cookieA, 'POST', resource1 + '/view', {
        clientKind: 'web',
        presentation
      });
      expect(web.statusCode === 200, 'web view refused: ' + web.body);
      expect(web.json().transport === 'cdp-screencast', 'web view transport: ' + web.body);
      const desktop = await interaction(http, cookieA2, 'POST', resource1 + '/view', {
        clientKind: 'desktop',
        presentation
      });
      expect(desktop.statusCode === 200, 'desktop view refused: ' + desktop.body);
      const stateWeb = await interaction(http, cookieA, 'GET', resource1 + '/state');
      const stateDesktop = await interaction(http, cookieA2, 'GET', resource1 + '/state');
      expect(stateWeb.statusCode === 200 && stateDesktop.statusCode === 200, 'state refused');
      expect(
        stateWeb.json().fence === stateDesktop.json().fence,
        'two clients saw different fences'
      );
      const after = await pool.query(
        'SELECT count(*)::int AS n FROM agent_runs WHERE session_id=$1',
        [s1]
      );
      expect(after.rows[0].n === before.rows[0].n, 'view negotiation rebuilt runs');
      return { transport: web.json().transport, runsUnchanged: true };
    })();
  });

  // A07 — takeover, exclusive human input, honest refusals, handback continuation.
  let resource2, s2;
  await record('A07-takeover', () => {
    return (async () => {
      const turn = await submitTurn(http, cookieA, providerA.id, 'A07-turn1', undefined);
      s2 = turn.sessionId;
      resource2 = turn.results[0].parsed.resourceId;
      const target = nodeTarget(turn.results, 'textbox', '姓名');
      const taken = await interaction(http, cookieA, 'POST', resource2 + '/takeover', {});
      expect(taken.statusCode === 200, 'takeover failed: ' + taken.body);
      const token = await interaction(http, cookieA, 'POST', resource2 + '/controller-token', {});
      expect(token.statusCode === 200, 'controller token failed: ' + token.body);
      const set = await interaction(http, cookieA, 'POST', resource2 + '/action', {
        controllerToken: token.json().controllerToken,
        action: {
          kind: 'set_text',
          target,
          text: 'human-during-takeover',
          mode: 'replace'
        }
      });
      expect(set.statusCode === 200, 'human action refused: ' + set.body);
      expect(
        set.json().receipt?.execution === 'completed',
        'human action did not complete: ' + set.body
      );
      const verify = await submitTurn(http, cookieA, providerA.id, 'A07-verify-human', s2);
      const read = verify.results[0];
      expect(
        resultCarries(read, 'human-during-takeover'),
        'human text did not land in the live page: ' + read.raw.slice(0, 200)
      );
      return { resource: resource2 };
    })();
  });
  await record('A07-no-interleave', () => {
    return (async () => {
      expect(resource2, 'A07-takeover must pass first');
      const busy = await submitTurn(http, cookieA, providerA.id, 'A07-busy', s2);
      expect(
        busy.results[0].raw.includes('resource_busy') &&
          busy.results[0].raw.includes('human controller'),
        'agent INPUT during human control was not refused: ' + busy.results[0].raw.slice(0, 200)
      );
      const observed = busy.results[1].parsed?.observation ?? busy.results[1].parsed;
      expect(
        observed && Array.isArray(observed.parts),
        'read-only observe during human control failed: ' + busy.results[1].raw.slice(0, 200)
      );
      return { inputRefused: true, observeAvailable: true };
    })();
  });
  await record('A07-handback', () => {
    return (async () => {
      expect(resource2, 'A07-takeover must pass first');
      const resumed = await interaction(http, cookieA, 'POST', resource2 + '/resume', {});
      expect(resumed.statusCode === 200, 'resume failed: ' + resumed.body);
      expect(resumed.json().controlMode === 'agent', 'resume did not return control to agent');
      expect(
        resumed.json().regrantedLeaseId,
        'resume did not re-grant the interrupted agent lease'
      );
      const after = await submitTurn(http, cookieA, providerA.id, 'A07-turn3', s2);
      const observed = after.results[0].parsed?.observation ?? after.results[0].parsed;
      expect(observed && Array.isArray(observed.parts), 'post-handback observe failed');
      expect(
        after.results.length === 2,
        'post-handback set_text step missing: ' + after.results.length
      );
      const read = await submitTurn(http, cookieA, providerA.id, 'A07-verify-human', s2);
      expect(
        resultCarries(read.results[0], 'agent-after-handback'),
        'post-handback agent text did not land: ' + read.results[0].raw.slice(0, 200)
      );
      return { regrantedLeaseId: resumed.json().regrantedLeaseId, agentResumed: true };
    })();
  });

  // A26 — control transfer across clients: exclusive, dead tokens, honest 409.
  await record('A26', () => {
    return (async () => {
      expect(resource2, 'A07-takeover must pass first');
      expect(lastObs, 'no live observation available for controller actions');
      const anyTarget = {
        observationId: lastObs.observationId,
        targetRef: 'dom:any',
        revision: lastObs.revision
      };
      const first = await interaction(http, cookieA, 'POST', resource2 + '/takeover', {});
      expect(first.statusCode === 200, 'takeover A failed: ' + first.body);
      const second = await interaction(http, cookieA2, 'POST', resource2 + '/takeover', {});
      expect(
        second.statusCode === 409,
        'concurrent takeover must refuse while human-held, got ' + second.statusCode
      );
      boundaries.push(
        'A26: controller→controller replacement is refused by design (§9.2 single controller); cross-client transfer goes through handback + takeover'
      );
      const token1 = (
        await interaction(http, cookieA, 'POST', resource2 + '/controller-token', {})
      ).json().controllerToken;
      const alive = await interaction(http, cookieA, 'POST', resource2 + '/action', {
        controllerToken: token1,
        action: { kind: 'activate', target: anyTarget }
      });
      expect(
        alive.statusCode === 200 && alive.json().receipt,
        'token1 action before handback failed: ' + alive.body
      );
      const resumed = await interaction(http, cookieA, 'POST', resource2 + '/resume', {});
      expect(resumed.statusCode === 200, 'handback failed');
      const dead = await interaction(http, cookieA, 'POST', resource2 + '/action', {
        controllerToken: token1,
        action: { kind: 'activate', target: anyTarget }
      });
      expect(
        dead.statusCode === 200 && dead.json().refused && dead.json().refused.code === 'lease_dead',
        'stale token must die at the control boundary after handback: ' + dead.body.slice(0, 200)
      );
      const secondTake = await interaction(http, cookieA2, 'POST', resource2 + '/takeover', {});
      expect(
        secondTake.statusCode === 200,
        'client-2 takeover after handback failed: ' + secondTake.body
      );
      const token2 = (
        await interaction(http, cookieA2, 'POST', resource2 + '/controller-token', {})
      ).json().controllerToken;
      const ok = await interaction(http, cookieA2, 'POST', resource2 + '/action', {
        controllerToken: token2,
        action: { kind: 'activate', target: anyTarget }
      });
      expect(ok.statusCode === 200 && ok.json().receipt, 'client-2 action failed: ' + ok.body);
      await interaction(http, cookieA2, 'POST', resource2 + '/resume', {});
      return { staleTokenDead: true, secondClientActed: true };
    })();
  });

  // A08 — stop: tombstone, no new input on the stopped resource.
  await record('A08', () => {
    return (async () => {
      const turn = await submitTurn(http, cookieA, providerA.id, 'A08-turn1', undefined);
      const resource3 = turn.results[0].parsed.resourceId;
      const stopped = await interaction(http, cookieA, 'POST', resource3 + '/stop', {
        reason: 'acceptance-stop'
      });
      expect(
        stopped.statusCode === 200 && stopped.json().stopped === true,
        'stop failed: ' + stopped.body
      );
      const after = await submitTurn(http, cookieA, providerA.id, 'A08-after', turn.sessionId);
      expect(
        after.results[0].raw.includes('resource_busy') ||
          after.results[0].raw.includes('target_changed'),
        'observation on the stopped resource was not refused: ' + after.results[0].raw.slice(0, 200)
      );
      const stones = await pool.query(
        'SELECT count(*)::int AS n FROM interaction_cancel_tombstones WHERE resource_id=$1',
        [resource3]
      );
      expect(stones.rows[0].n >= 1, 'stop wrote no tombstone');
      return { resource: resource3 };
    })();
  });

  // A04 — two accounts, two isolated browsers; pointer is session-scoped.
  await record('A04', () => {
    return (async () => {
      const own = await submitTurn(http, cookieB, providerB.id, 'A04-B-open', undefined);
      const resourceB = own.results[0].parsed.resourceId;
      expect(
        resourceB && resourceB !== resource1 && resourceB !== resource2,
        'accounts share a resource'
      );
      const closed = own.results[2].parsed;
      expect(
        closed && (closed.closed === true || closed.stopped === true),
        'browser.close did not report closed: ' + own.results[2].raw.slice(0, 200)
      );
      const stranded = await submitTurn(http, cookieB, providerB.id, 'A04-B-nopointer', undefined);
      expect(
        stranded.results[0].raw.includes('browser_resource_required'),
        'a pointer-less session observed a browser without opening one: ' +
          stranded.results[0].raw.slice(0, 200)
      );
      const ownership = await pool.query(
        `SELECT owner_account_id, count(*)::int AS n FROM interaction_resources GROUP BY owner_account_id ORDER BY n DESC`
      );
      expect(
        ownership.rows.length === 2,
        'resources are not partitioned by owner: ' + JSON.stringify(ownership.rows)
      );
      return { resourceB, owners: ownership.rows.length };
    })();
  });

  // A03 database corroboration — one activation across both turns.
  await record('A03-ledger', () => {
    return (async () => {
      expect(resource1, 'A03 must pass first');
      const activations = await pool.query(
        'SELECT generation, status FROM interaction_activations WHERE resource_id=$1',
        [resource1]
      );
      expect(
        activations.rows.length === 1,
        'cross-turn continuity restarted the activation: ' + JSON.stringify(activations.rows)
      );
      return { activations: activations.rows.length };
    })();
  });
  boundaries.push(
    'A09 mid-flight crash replay is verified component-level (tests/interaction/recovery.test.ts); this script covers graceful cleanup plus the kill-check orphan probe'
  );
  boundaries.push(
    'client session-page mounting (interaction view in the React session surface) is WP07 follow-up work; this acceptance covers the server-side P1 chain and HTTP surface'
  );
}

// ---- default (in-process) run -------------------------------------------------
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw Error('Dedicated test database required');
  const daily = existsSync('config/local.yaml') ? await loadConfig('config/local.yaml') : null;
  const endpoint = (connection) => {
    const url = new URL(connection);
    return `${['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? 'loopback' : url.hostname}:${url.port || 5432}${url.pathname}`;
  };
  if (
    daily?.database &&
    endpoint(loaded.database.connectionString) === endpoint(daily.database.connectionString)
  )
    throw Error('TEST database must differ from daily database');
  const database = { ...loaded.database, schema };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database,
    server: { host: '127.0.0.1', port },
    artifacts: { directory: artifactsDir },
    identity: { cookieName: 'keeco_' + schema },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' },
    browserUse: {
      launchRoot,
      headless: true,
      devServices: [{ host: '127.0.0.1', port: site.address().port, label: 'acceptance-site' }],
      leaseTtlMs: 900_000,
      nodeId: 'browser-cu-acceptance',
      authorityDomain: 'keeco-acceptance'
    }
  });
  if (killCheck) {
    // §21 strong-kill probe: a real supervised API process opens a browser,
    // then dies by SIGKILL. Orphan Chromium is counted (and reaped) — the
    // manifest reports the count honestly; graceful-path cleanup cannot be
    // expected from SIGKILL by design.
    const filename = resolve(root, 'api.json');
    writeFileSync(filename, JSON.stringify(config), { mode: 0o600 });
    child = spawn(process.execPath, ['apps/api/dist/index.js', '--config', filename], {
      stdio: 'ignore'
    });
    const exited = new Promise((done) => child.once('exit', done));
    let baseUrl = 'http://127.0.0.1:' + port;
    let ready = false;
    for (let attempt = 0; attempt < 120 && !ready; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw Error('Supervised API exited early');
      try {
        ready = (await fetch(baseUrl + '/health/ready')).ok;
      } catch {
        /* not bound yet */
      }
      if (!ready) await new Promise((done) => setTimeout(done, 500));
    }
    if (!ready) throw Error('Supervised API readiness timed out');
    const http = clientFor(baseUrl);
    const cookie = await http.register(
      'browser-cu-kill@example.test',
      'Browser-cu-kill-123456',
      '强杀验收'
    );
    const provider = await http.provider(cookie, 'browser-cu-kill');
    const turn = await submitTurn(http, cookie, provider.id, 'A03-turn1', undefined);
    expect(turn.results[0].parsed?.opened === true, 'kill-check open failed');
    child.kill('SIGKILL');
    await exited;
    await new Promise((done) => setTimeout(done, 1500));
    record('kill-check-orphans', () => {
      const leaked = chromiumPids();
      return {
        orphanChromiumAfterKill: leaked.length,
        note: 'reported honestly; no in-process watchdog exists before WP08'
      };
    });
    boundaries.push(
      'SIGKILL orphans Chromium by design — the WP08 watchdog owns reaping; this probe counts and reaps them'
    );
    app = null;
  } else {
    app = (await buildApp(config)).app;
    await scenarios(clientFor(app));
  }
} catch (error) {
  results.push({ id: 'harness', status: 'fail', error: error.message });
} finally {
  await close();
}

const failed = results.filter((entry) => entry.status === 'fail');
const manifest = {
  schema: 'browser-computer-use-acceptance/1',
  at: new Date().toISOString(),
  mode: killCheck ? 'kill-check' : 'in-process',
  scenarios: results,
  boundaries,
  cleanup,
  modelRequests
};
mkdirSync(manifestDir, { recursive: true });
const manifestPath = resolve(
  manifestDir,
  'browser-computer-use-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
);
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(
  JSON.stringify({
    manifest: manifestPath,
    failed: failed.length,
    passed: results.length - failed.length,
    cleanup,
    modelRequests
  })
);
if (failed.length || orphans.length) {
  for (const entry of failed) console.error('FAILED ' + entry.id + ': ' + (entry.error ?? ''));
  process.exitCode = 1;
}
