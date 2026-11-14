// 真实模型端到端小样本 (handoff 指令①) — Browser-use P1 chain against REAL
// provider models instead of the deterministic stand-in.
//
/* global FormData, Blob */
//
// What this proves beyond browser-computer-use.mjs: a real tool model drives
// the browser tools through the personal-provider path (real baseUrl + real
// sealed credential re-sealed into the isolated schema), a real VISION model
// consumes an uploaded frame attachment (a discriminating question whose
// answer exists only in the pixels), steer annotations reach the model
// mid-run ([target annotations] supplement), human takeover lands mid-run on
// a live page, downloads deliver through the owner attachment plane, and a
// fix-loop closes through project files CAS + workspace re-materialization.
//
// Credential discipline (per the 2026-10-15 handoff):
//   - The shared development database is touched by exactly ONE read-only
//     SELECT (model_providers row for --provider). Nothing is ever written.
//   - masterKey and the decrypted apiKey live in memory only; neither is
//     logged, written to the manifest, or persisted anywhere in the workspace.
//     The apiKey is re-sealed by the ISOLATED app's own master key through
//     POST /api/v1/model-providers?scope=own and the throwaway schema is
//     dropped on every exit path.
//   - Missing source config / provider row / decryption = an explicit BLOCKING
//     error, never a silent skip or a fallback to a fake model.
//
// Caps (调用/token/时长/费用): per-run tool-call ceiling, per-run wall
// deadline, whole-run total request and token ceilings — enforced by polling
// usage_events/agent_calls/agent_runs and POST /runs/:id/cancel on breach.
// Personal providers carry no catalog pricing, so usage_events.cost_micros is
// NULL: tokens are the metered truth, costs are NOT fabricated.
//
// Manifest schema (browser-computer-use-real-model/1):
//   {
//     at, provider: {key, baseUrl, toolModel, visionModel},
//     caps: {...}, scenarios: [{id, status, attempts, detail?, error?}],
//     totals: {requests, promptTokens, completionTokens, totalTokens},
//     boundaries: string[], cleanup: {schemaDropped, dirsRemoved, orphanChromium}
//   }
//
// Usage:
//   node scripts/acceptance/browser-computer-use-real-model.mjs \
//     [--source-config <main-checkout config/local.yaml>] \
//     [--provider minimax] [--tool-model MiniMax-M2.5] [--vision-model MiniMax-M3] \
//     [--max-calls-per-run 16] [--max-total-requests 250] [--max-total-tokens 500000] \
//     [--run-deadline-ms 360000] [--manifest-dir .local/acceptance] \
//     [--scenarios dom-vision,file-delivery,screenshot-consumption,annotation-supplement,human-takeover,fix-loop]
//
// Requires .local/test-database.yaml (dedicated TEST database), the pinned
// Playwright Chromium build, network access to the real provider, and a
// source config whose database holds the sealed provider credential.
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { SecretsBox } from '@keeco/secrets';
import { chromium } from 'playwright';
import { buildApp } from '../../apps/api/dist/app.js';

// ---- args ---------------------------------------------------------------------
function argOf(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')
    ? process.argv[index + 1]
    : fallback;
}
const sourceConfigPath = argOf('source-config', '../../config/local.yaml');
const providerKey = argOf('provider', 'minimax');
const toolModel = argOf('tool-model', 'MiniMax-M2.5');
const visionModel = argOf('vision-model', 'MiniMax-M3');
const maxCallsPerRun = Number(argOf('max-calls-per-run', '16'));
const maxTotalRequests = Number(argOf('max-total-requests', '250'));
const maxTotalTokens = Number(argOf('max-total-tokens', '500000'));
const runDeadlineMs = Number(argOf('run-deadline-ms', '360000'));
// S6 fix-loop turns run against a slow provider with page-sized contexts
// (run 14-20-03: 14 requests/417K tokens still in flight at the 360s wall) —
// those turns settle under this widened per-run deadline instead.
const slowRunDeadlineMs = Number(argOf('slow-run-deadline-ms', '540000'));
const manifestDir = argOf('manifest-dir', '.local/acceptance');
const scenarioFilter = argOf(
  'scenarios',
  'dom-vision,file-delivery,screenshot-consumption,annotation-supplement,human-takeover,fix-loop'
).split(',');
const { fetch, setTimeout } = globalThis;

if (!existsSync(chromium.executablePath()))
  throw Error('Pinned Playwright Chromium is not installed; this acceptance never skips silently');
if (!existsSync(sourceConfigPath))
  throw Error(
    'BLOCKED (缺凭据): source config not found at ' +
      resolve(sourceConfigPath) +
      ' — pass --source-config <path to a config/local.yaml whose database holds sealed provider credentials>'
  );

function expect(condition, message) {
  if (!condition) throw Error(message);
}

// ---- synthetic site (identical surface to the fixture acceptance) --------------
const DOWNLOAD_BODY = 'KeeCo real-model download staging verification\n'.repeat(96);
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

// ---- fix-loop static site (serves the MATERIALIZED project tree per request) ---
// The root is attached after the project materializes; until then every
// request 404s. Files are re-read per request so re-materialization after the
// CAS fix is what changes the page, proving the whole files→workspace loop.
let fixSiteRoot = null;
const fixSite = createServer((request, response) => {
  void (async () => {
    if ((request.url ?? '/') !== '/' || !fixSiteRoot) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    try {
      const html = readFileSync(resolve(fixSiteRoot, 'index.html'));
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
    } catch {
      response.writeHead(404);
      response.end('not materialized yet');
    }
  })();
});
await new Promise((done) => fixSite.listen(0, '127.0.0.1', done));
const fixSiteUrl = 'http://127.0.0.1:' + fixSite.address().port;

const BUGGY_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>KeeCo fix-loop page</title></head><body>
<form id="form">
<label for="name">姓名</label><input id="name" name="name" type="text">
<button type="button" id="submit" onclick="submitReport()">提交</button>
</form>
<div id="status">idle</div>
</body></html>`;
const FIXED_HTML = BUGGY_HTML.replace(
  'onclick="submitReport()"',
  `onclick="document.getElementById('status').textContent='submitted'"`
);

// ---- credential sourcing: ONE read-only SELECT on the shared database ----------
let providerBaseUrl;
let providerApiKey;
{
  const source = await loadConfig(sourceConfigPath);
  if (!source.database?.connectionString)
    throw Error('BLOCKED (缺凭据): source config has no database.connectionString');
  if (!source.secrets?.masterKey)
    throw Error('BLOCKED (缺凭据): source config has no secrets.masterKey');
  const shared = createPool({ ...source.database, maxConnections: 2 }, () => {});
  let rows;
  try {
    rows = (
      await shared.query(
        `SELECT id, tenant_id, provider_key, base_url, credential_ref, owner_user_id
         FROM keeco.model_providers
         WHERE status = 'active' AND NOT deleted
         ORDER BY (owner_user_id IS NULL) DESC, created_at DESC`
      )
    ).rows;
  } finally {
    await shared.end(); // the shared database is closed before anything else runs
  }
  const matching = rows.filter((candidate) => candidate.provider_key === providerKey);
  if (matching.length === 0) {
    throw Error(
      'BLOCKED (缺凭据): no active provider "' +
        providerKey +
        '" in the shared database. Available keys: ' +
        rows.map((candidate) => candidate.provider_key).join(', ')
    );
  }
  const row = matching[0];
  providerBaseUrl = row.base_url;
  const box = new SecretsBox({
    masterKey: source.secrets.masterKey,
    ...(source.secrets.previousMasterKeys
      ? { previousMasterKeys: source.secrets.previousMasterKeys }
      : {})
  });
  try {
    providerApiKey = new ProviderCredentialResolver(box).resolve({
      id: row.id,
      tenantId: row.tenant_id,
      baseUrl: row.base_url,
      credentialRef: row.credential_ref
    });
  } catch (error) {
    throw new Error(
      'BLOCKED (缺凭据): credential for "' + providerKey + '" does not decrypt: ' + error.message,
      { cause: error }
    );
  }
  expect(
    typeof providerApiKey === 'string' && providerApiKey.length > 8,
    'decrypted credential is empty for provider ' + providerKey
  );
}

// ---- isolated environment ------------------------------------------------------
const schema = 'browser_cu_rm_' + randomBytes(8).toString('hex');
const root = mkdtempSync(resolve(tmpdir(), 'keeco-browser-cu-rm-'));
const launchRoot = resolve(root, 'launch');
const artifactsDir = resolve(root, 'artifacts');
// Project workspaces (fix-loop sandbox) must live where the local Docker
// daemon can bind-mount them: this machine's colima shares ONLY the main
// checkout's .local/project-runtime — not macOS tmpdir, not the worktree
// (the same constraint tests/helpers/docker-mountable.ts encodes). Anywhere
// else the sandbox container fails with project_sandbox_unavailable.
const repoRoot = resolve('.');
const mainCheckout = existsSync(resolve(repoRoot, '../..', 'package.json'))
  ? resolve(repoRoot, '../..')
  : repoRoot;
const projectsRoot = mkdtempSync(
  resolve(mainCheckout, '.local/project-runtime', 'keeco-rm-projects-')
);
mkdirSync(launchRoot);
mkdirSync(artifactsDir);
// Ephemeral listener port: parallel acceptance runs (other sessions) must
// never collide. Probed before buildApp — the config schema requires 1–65535.
const port = await new Promise((resolvePort, reject) => {
  const probe = netServer();
  probe.listen(0, '127.0.0.1', () => {
    const bound = probe.address().port;
    probe.close(() => resolvePort(bound));
  });
  probe.on('error', reject);
});
let pool, app, baseUrl, closing;
let actorCookie = null;
let cleanup = { schemaDropped: false, dirsRemoved: false, orphanChromium: 0 };
const orphans = [];
const results = [];
const boundaries = [];
const scenarioUsage = [];

function chromiumPids() {
  try {
    return execFileSync('pgrep', ['-f', launchRoot], { encoding: 'utf8' })
      .split('\n')
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}
async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      await app?.close();
    } finally {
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
        if (site.listening) await new Promise((done) => site.close(done));
        if (fixSite.listening) await new Promise((done) => fixSite.close(done));
        try {
          // Only our own mkdtemp'd dir — never other .local/project-runtime
          // content that may belong to concurrent sessions.
          rmSync(projectsRoot, { recursive: true, force: true });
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

/** Post-mortem dump on scenario failure: the DB truth behind every wait. */
async function dumpDiagnostics(id) {
  if (!pool) return;
  const resources = (
    await pool.query(
      'SELECT id, kind, status, owner_account_id, created_at, updated_at FROM interaction_resources ORDER BY created_at'
    )
  ).rows;
  const runs = (
    await pool.query(
      'SELECT id, session_id, status, left(output, 120) AS out, failure FROM agent_runs ORDER BY created_at DESC LIMIT 3'
    )
  ).rows;
  const calls = (
    await pool.query(
      `SELECT run_id, capability_id, status, created_at,
              left(result::text, 220) AS result_excerpt, left(error::text, 220) AS error_excerpt
       FROM agent_calls ORDER BY created_at DESC LIMIT 12`
    )
  ).rows;
  console.error('DIAG[' + id + '] resources=' + JSON.stringify(resources));
  console.error('DIAG[' + id + '] runs=' + JSON.stringify(runs));
  console.error('DIAG[' + id + '] calls=' + JSON.stringify(calls));
  // 2026-10-15 lesson: the 12-call window missed browser.act entirely, so S2's
  // "click completed" was only the model's own plan text. Every browser.* call
  // of the recent runs is dumped with fuller excerpts — tool receipts are the
  // verified facts; plan steps are model claims.
  const browserCalls = (
    await pool.query(
      `SELECT run_id, capability_id, status, created_at,
              left(result::text, 500) AS result_excerpt, left(error::text, 500) AS error_excerpt
       FROM agent_calls
       WHERE run_id = ANY($1) AND capability_id LIKE 'browser.%'
       ORDER BY created_at`,
      [runs.map((run) => run.id)]
    )
  ).rows;
  console.error('DIAG[' + id + '] browser_calls=' + JSON.stringify(browserCalls));
  // Capability histogram per recent run — the loop shape (did the model ever
  // open? what did it hammer?) survives even when the 12-call window misses
  // the beginning of a ballooning run.
  const histogram = (
    await pool.query(
      `SELECT run_id, capability_id, count(*)::int AS n
       FROM agent_calls WHERE run_id = ANY($1) GROUP BY run_id, capability_id ORDER BY run_id, n DESC`,
      [runs.map((run) => run.id)]
    )
  ).rows;
  console.error('DIAG[' + id + '] histogram=' + JSON.stringify(histogram));
}
async function record(id, fn) {
  const startedAt = new Date();
  try {
    const detail = await fn();
    results.push({ id, status: 'pass', ...(detail ?? {}) });
  } catch (error) {
    results.push({ id, status: 'fail', error: error.message });
    await dumpDiagnostics(id).catch(() => {});
    // Cancel leaked live runs: a failed scenario must not leave runs (and
    // their browser leases/Chromium) spinning against the token budget.
    if (pool && actorCookie) {
      const leaked = (
        await pool
          .query("SELECT id FROM agent_runs WHERE status='running'")
          .catch(() => ({ rows: [] }))
      ).rows;
      for (const run of leaked)
        await inject('POST', '/api/v1/runs/' + run.id + '/cancel', {
          cookie: actorCookie,
          payload: {}
        }).catch(() => {});
    }
  } finally {
    const usage = await usageSince(startedAt).catch(() => null);
    scenarioUsage.push({
      id,
      durationMs: Date.now() - startedAt.getTime(),
      ...(usage ?? {})
    });
  }
}

// ---- HTTP client over the REAL listener (multipart needs real fetch) -----------
function cookieOf(response) {
  const raw = response.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  expect(typeof first === 'string' && first, 'response carried no session cookie');
  return first.split(';')[0];
}
async function inject(method, url, { cookie, payload } = {}) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(payload === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(120000)
  });
  const body = await response.text();
  return {
    statusCode: response.status,
    headers: { 'set-cookie': response.headers.getSetCookie() },
    body,
    json: () => JSON.parse(body)
  };
}
async function register(email, password, displayName) {
  const response = await inject('POST', '/api/v1/auth/register', {
    payload: { email, password, displayName }
  });
  expect(response.statusCode === 201, 'registration failed: ' + response.body);
  return cookieOf(response);
}
async function uploadAttachment(cookie, bytes, mediaType, filename) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mediaType }), filename);
  const response = await fetch(baseUrl + '/api/v1/agent-attachments', {
    method: 'POST',
    headers: { cookie },
    body: form,
    signal: AbortSignal.timeout(60000)
  });
  const body = await response.text();
  // fetch Response has .status (not .statusCode, which inject() normalizes) —
  // the raw === 201 compared undefined and failed on a successful upload
  // (rerun 15-45: body was a ready attachment row).
  expect(response.status === 201, 'attachment upload failed: ' + body);
  return JSON.parse(body).id;
}
async function interaction(cookie, method, suffix, payload) {
  return inject(method, '/api/v1/interactions/' + suffix, {
    cookie,
    ...(payload === undefined ? {} : { payload })
  });
}

// ---- caps + usage accounting ---------------------------------------------------
async function usageSince(since) {
  const row = (
    await pool.query(
      `SELECT count(*)::int AS requests,
              coalesce(sum(prompt_tokens),0)::int AS "promptTokens",
              coalesce(sum(completion_tokens),0)::int AS "completionTokens",
              coalesce(sum(total_tokens),0)::int AS "totalTokens"
       FROM usage_events WHERE created_at >= $1`,
      [since]
    )
  ).rows[0];
  return row;
}
async function enforceCaps(cookie, runIds) {
  const totals = (
    await pool.query(
      `SELECT count(*)::int AS requests, coalesce(sum(total_tokens),0)::int AS tokens FROM usage_events`
    )
  ).rows[0];
  if (totals.requests > maxTotalRequests || totals.tokens > maxTotalTokens) {
    for (const runId of runIds)
      await inject('POST', '/api/v1/runs/' + runId + '/cancel', { cookie, payload: {} }).catch(
        () => {}
      );
    throw Error(
      `CAP BREACH: ${totals.requests} requests / ${totals.tokens} tokens exceed ` +
        maxTotalRequests +
        ' / ' +
        maxTotalTokens +
        ' (live runs cancelled)'
    );
  }
  for (const runId of runIds) {
    const calls = (
      await pool.query(`SELECT count(*)::int AS n FROM agent_calls WHERE run_id=$1`, [runId])
    ).rows[0].n;
    if (calls > maxCallsPerRun) {
      await inject('POST', '/api/v1/runs/' + runId + '/cancel', { cookie, payload: {} }).catch(
        () => {}
      );
      throw Error(
        `CAP BREACH: run ${runId} used ${calls} tool calls > ${maxCallsPerRun} (run cancelled)`
      );
    }
  }
}
async function runsOf(sessionId) {
  return (
    await pool.query(
      'SELECT id, status, output, failure FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC',
      [sessionId]
    )
  ).rows;
}
async function settle(cookie, sessionId, label, deadlineMs = runDeadlineMs) {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    expect(Date.now() < deadline, label + ': run deadline exceeded (' + deadlineMs + 'ms)');
    await new Promise((done) => setTimeout(done, 2000));
    const runs = await runsOf(sessionId);
    await enforceCaps(
      cookie,
      runs.map((run) => run.id)
    );
    for (const run of runs) {
      const { approvals } = (
        await inject('GET', '/api/v1/runs/' + run.id + '/approvals', { cookie })
      ).json();
      for (const approval of approvals.filter((item) => item.actionable)) {
        if (!String(approval.capabilityId).startsWith('browser.'))
          throw Error(
            'unexpected approval capability in isolated acceptance: ' + approval.capabilityId
          );
        await inject('POST', '/api/v1/runs/' + run.id + '/approvals/' + approval.callId, {
          cookie,
          payload: { decision: 'approved', requestDigest: approval.requestDigest }
        });
      }
    }
    const view = (await inject('GET', '/api/v1/sessions/' + sessionId, { cookie })).json();
    if (view.liveRun || view.inputs.some((input) => input.status === 'queued')) continue;
    const failed = runs.find((run) => run.status === 'failed');
    if (failed) throw Error(label + ': run failed: ' + JSON.stringify(failed.failure));
    const settledRun = runs[0];
    expect(
      settledRun && settledRun.status === 'succeeded',
      label + ': run did not succeed: ' + JSON.stringify(settledRun)
    );
    return settledRun;
  }
}
async function submitTurn(cookie, modelId, text, sessionId, options = {}) {
  const draft = await inject('POST', '/api/v1/session-drafts', { cookie, payload: {} });
  expect(draft.statusCode === 201, 'draft failed: ' + draft.body);
  const submitted = await inject('POST', '/api/v1/session-inputs', {
    cookie,
    payload: {
      submissionToken: draft.json().submissionToken,
      ...(sessionId ? { sessionId } : {}),
      kind: 'advance',
      text,
      modelId,
      ...(options.attachmentVersionIds
        ? { attachmentVersionIds: options.attachmentVersionIds }
        : {})
    }
  });
  expect(submitted.statusCode === 202, 'submit failed: ' + submitted.body);
  return submitted.json().sessionId;
}
async function submitSettled(cookie, modelId, text, sessionId, options = {}) {
  const id = await submitTurn(cookie, modelId, text, sessionId, options);
  const run = await settle(cookie, id, text.slice(0, 24), options.deadlineMs);
  return { sessionId: id, runId: run.id, output: String(run.output ?? '') };
}

// ---- shared interaction helpers ------------------------------------------------
async function listBrowserResources(cookie) {
  const list = await interaction(cookie, 'GET', 'resources');
  expect(list.statusCode === 200, 'resource list failed: ' + list.body);
  // The listing route returns `resourceId` (client-port shape), while every
  // consumer here addresses resources by `id` — normalize once at the boundary.
  // Before this, knownResources mapped to [undefined,…], the exclusion Set
  // held `undefined`, and nextBrowserResource excluded EVERY entry — the
  // 90s/60s "timed out waiting for this turn's browser resource" across
  // S3/S4/S5 (run 13-59-29) while the DB rows sat there active and owned.
  return list
    .json()
    .resources.filter((resource) => resource.kind === 'browser')
    .map((resource) => ({ ...resource, id: resource.resourceId }));
}
/**
 * The browser resource THIS turn opened — earlier scenarios leave live
 * resources behind, so "the newest" is only unambiguous when the ones that
 * already existed are excluded. The excludeIds snapshot alone is not enough:
 * a prior scenario's cancelled run can transition its leftover resource back
 * into the listing (ready/active/draining) AFTER this scenario's snapshot,
 * and the model's own open is still seconds away (first model response ~5s
 * plus approval-pump latency) — rerun 15-08's S3 latched exactly such a leftover
 * at t≈4s and then waited 30s for frames newer than scenarioStart. The
 * `since` floor closes that: only rows CREATED inside this scenario's window
 * count as "this turn's" resource.
 */
async function nextBrowserResource(cookie, excludeIds, since) {
  const excluded = new Set(excludeIds);
  return (await listBrowserResources(cookie)).find(
    (resource) =>
      resource.kind === 'browser' &&
      !excluded.has(resource.id) &&
      (since === undefined || new Date(resource.createdAt).getTime() >= since.getTime() - 1)
  );
}
async function waitFor(fn, what, timeoutMs = 30000, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    expect(Date.now() < deadline, 'timed out waiting for ' + what);
    await new Promise((done) => setTimeout(done, intervalMs));
  }
}
async function observe(cookie, resourceId) {
  const response = await interaction(cookie, 'GET', resourceId + '/observe?modes=dom');
  expect(response.statusCode === 200, 'observe failed: ' + response.body);
  return response.json().observation ?? response.json();
}
function nodeOf(observation, role, name) {
  for (const part of observation.parts ?? []) {
    if (part.mode !== 'dom') continue;
    for (const node of part.nodes ?? [])
      if (node.role === role && node.name === name)
        return {
          observationId: observation.observationId,
          targetRef: node.ref,
          revision: observation.revision,
          node
        };
  }
  throw Error(`node ${role}/${name} not found in observation`);
}
async function liveRunOf(cookie, sessionId) {
  const view = (await inject('GET', '/api/v1/sessions/' + sessionId, { cookie })).json();
  return view.liveRun ?? null;
}

// ---- boot the isolated app -----------------------------------------------------
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw Error('Dedicated test database required');
  const database = { ...loaded.database, schema };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database,
    server: { host: '127.0.0.1', port },
    artifacts: { directory: artifactsDir },
    identity: { cookieName: 'keeco_' + schema },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    // 'warn' (not 'silent'): frame-source drop diagnostics surface through
    // app.log.warn — the S3 investigation needs every silent path visible.
    logging: { level: 'warn' },
    browserUse: {
      launchRoot,
      headless: true,
      devServices: [
        { host: '127.0.0.1', port: site.address().port, label: 'acceptance-site' },
        { host: '127.0.0.1', port: fixSite.address().port, label: 'fix-site' }
      ],
      leaseTtlMs: 900_000,
      nodeId: 'browser-cu-real-model',
      authorityDomain: 'keeco-acceptance'
    },
    projects: { workspacesDirectory: projectsRoot }
  });
  app = (await buildApp(config)).app;
  await app.listen({ host: '127.0.0.1', port });
  baseUrl = 'http://127.0.0.1:' + port;
} catch (error) {
  results.push({ id: 'harness', status: 'fail', error: error.message });
  await close();
}

// ---- scenarios ------------------------------------------------------------------
if (baseUrl) {
  const cookie = await register(
    'browser-cu-real@example.test',
    'Browser-cu-real-123456',
    '真实模型验收'
  );
  const providerResponse = await inject('POST', '/api/v1/model-providers?scope=own', {
    cookie,
    payload: {
      providerKey: 'real-' + providerKey,
      name: 'real-' + providerKey,
      baseUrl: providerBaseUrl,
      apiKey: providerApiKey
    }
  });
  expect(providerResponse.statusCode < 300, 'provider create failed: ' + providerResponse.body);
  const providerId = providerResponse.json().data.id;
  const toolModelId = 'personal/' + providerId + '/' + toolModel;
  const visionModelId = 'personal/' + providerId + '/' + visionModel;
  // The plaintext key is no longer needed past this point — drop the reference
  // so it does not live in the module binding through the scenario loops.
  // eslint-disable-next-line no-useless-assignment -- intentional key hygiene: releases the plaintext reference
  providerApiKey = undefined;
  actorCookie = cookie;
  // Approval pump: browser.* capabilities gate on approvals. settle() approves
  // only while it polls, but live-window scenarios (S3/S4/S5) wait mid-run —
  // without an always-on pump, browser.open sits at 'intended' forever and no
  // resource ever appears (diag run 2026-10-15T13-51-49: all three scenarios
  // stuck identically; the fixture suite never saw this because its settle
  // loop was the only approval path AND its scenarios always settled first).
  let pumpStopped = false;
  const approvalPump = (async () => {
    while (!pumpStopped) {
      const runs = (
        await pool
          .query("SELECT id FROM agent_runs WHERE status='running'")
          .catch(() => ({ rows: [] }))
      ).rows;
      for (const run of runs) {
        const { approvals } = await inject('GET', '/api/v1/runs/' + run.id + '/approvals', {
          cookie
        })
          .then((response) => response.json())
          .catch(() => ({ approvals: [] }));
        for (const approval of approvals.filter((item) => item.actionable)) {
          if (!String(approval.capabilityId).startsWith('browser.'))
            console.error('DIAG[approval-pump] unexpected capability: ' + approval.capabilityId);
          await inject('POST', '/api/v1/runs/' + run.id + '/approvals/' + approval.callId, {
            cookie,
            payload: { decision: 'approved', requestDigest: approval.requestDigest }
          }).catch(() => {});
        }
      }
      await new Promise((done) => setTimeout(done, 1000));
    }
  })();

  // S1 — DOM reading through a REAL tool model.
  if (scenarioFilter.includes('dom-vision'))
    await record('dom-vision', async () => {
      const turn = await submitSettled(
        cookie,
        toolModelId,
        '用 browser 工具打开 ' +
          siteUrl +
          ' ，然后用 browser.read 读取页面。回答两个问题：1) 页面上提交按钮的文字是什么？2) 姓名输入框的标签文字是什么？请把两个答案各用一行给出。'
      );
      const output = turn.output;
      expect(output.includes('提交'), 'S1 answer lacks 提交: ' + output.slice(0, 300));
      expect(output.includes('姓名'), 'S1 answer lacks 姓名: ' + output.slice(0, 300));
      const calls = (
        await pool.query(
          `SELECT capability_id, status FROM agent_calls WHERE run_id=$1 ORDER BY created_at`,
          [turn.runId]
        )
      ).rows;
      expect(calls.length >= 2, 'S1 made too few tool calls: ' + JSON.stringify(calls));
      expect(
        calls.some((call) => call.capability_id.startsWith('browser.')),
        'S1 used no browser tool: ' + JSON.stringify(calls)
      );
      return {
        outputExcerpt: output.slice(0, 200),
        toolCalls: calls.map((call) => call.capability_id)
      };
    });

  // S2 — download click → browser.files → owner-attached delivery.
  if (scenarioFilter.includes('file-delivery'))
    await record('file-delivery', async () => {
      const scenarioStart = new Date();
      const turn = await submitSettled(
        cookie,
        toolModelId,
        // 规定性 prompt（run 14-20-03 教训：模型在表单/点击类任务上自循环，
        // browser.act 次数单调膨胀 16→41 打穿 cap）。本场景验证的是交付管线，
        // 不是模型自主性（那是 WP14）——逐步指令 + 明确禁止重复操作。
        '用 browser 工具按以下精确步骤执行，每步只做一次，不要重复读取或重复点击：' +
          '第1步 browser.open 打开 ' +
          siteUrl +
          ' ；' +
          '第2步 browser.act 点击文字为 download report 的链接，只点击一次；' +
          '第3步 browser.files 收集已下载的文件，只收集一次；' +
          '第4步 在回答中报告下载的文件名。' +
          '禁止：反复读取页面、重复点击链接、重新打开页面。'
      );
      const deliveries = (
        await pool.query(
          `SELECT d.filename, d.byte_size, d.attachment_id, a.digest
           FROM interaction_deliveries d JOIN artifacts a ON a.id = d.attachment_id
           WHERE d.filename='keeco-wp07-report.txt' AND d.created_at >= $1
           ORDER BY d.created_at DESC`,
          [scenarioStart]
        )
      ).rows;
      expect(deliveries.length >= 1, 'S2 wrote no delivery rows');
      const delivered = deliveries[0];
      expect(
        delivered.filename === 'keeco-wp07-report.txt',
        'S2 delivery filename mismatch: ' + delivered.filename
      );
      expect(
        String(delivered.digest).endsWith(DOWNLOAD_SHA256),
        'S2 delivery digest mismatch — bytes not the site download'
      );
      expect(
        turn.output.includes('keeco-wp07-report.txt') || turn.output.includes('download'),
        'S2 output never mentions the delivered file: ' + turn.output.slice(0, 300)
      );
      return { attachmentId: delivered.attachment_id, outputExcerpt: turn.output.slice(0, 200) };
    });

  // S3 — screenshot consumption by a REAL vision model (discriminating question).
  if (scenarioFilter.includes('screenshot-consumption'))
    await record('screenshot-consumption', async () => {
      const scenarioStart = new Date();
      // Fresh session; the ONLY page facts in the transcript are the open
      // result (url + title). 'download report' exists solely in the pixels.
      // Discovery rides the LIVE run window: resources list only while
      // ready/active/draining — the row delists once the browser session
      // closes at run end, so waiting after settlement can never see it.
      const knownResources = (await listBrowserResources(cookie)).map((resource) => resource.id);
      const sessionId = await submitTurn(
        cookie,
        toolModelId,
        '用 browser.open 打开 ' + siteUrl + ' ，不要做任何其他操作，报告打开是否成功。'
      );
      await waitFor(() => liveRunOf(cookie, sessionId), 'a live run', 60000);
      const resource = await waitFor(
        () => nextBrowserResource(cookie, knownResources, scenarioStart),
        "this turn's browser resource",
        90000
      );
      const frame = await waitFor(async () => {
        const rows = (
          await pool.query(
            `SELECT id, media_type, size_bytes FROM artifacts
             WHERE idempotency_key LIKE 'interaction:%'
               AND media_type IN ('image/jpeg','image/png') AND status='available'
               AND created_at >= $1
             ORDER BY created_at DESC LIMIT 1`,
            [scenarioStart]
          )
        ).rows;
        return rows[0] ?? null;
      }, 'a captured frame attachment');
      const frameResponse = await fetch(
        baseUrl + '/api/v1/interactions/' + resource.id + '/frames/' + frame.id,
        { headers: { cookie }, signal: AbortSignal.timeout(30000) }
      );
      expect(frameResponse.ok, 'frame bytes GET failed: ' + frameResponse.status);
      const bytes = new Uint8Array(await frameResponse.arrayBuffer());
      // pg returns bigint size_bytes as a STRING — a raw === would compare
      // number to string and always fail (rerun 15-42: first time this check
      // ever ran, it failed on 6283 === '6283').
      expect(bytes.byteLength === Number(frame.size_bytes), 'frame byte count mismatch');
      // Frame pixels are secured above; settle only now (frameBytes is
      // status-independent, but the resource row must exist for the GET).
      await settle(cookie, sessionId, 's3-open');
      const attachmentId = await uploadAttachment(
        cookie,
        bytes,
        frame.media_type,
        'frame.' + (frame.media_type === 'image/png' ? 'png' : 'jpg')
      );
      const answer = await submitSettled(
        cookie,
        visionModelId,
        '我附上了刚才那个页面的截图。只回答一个问题：截图中最下方那个链接的文字是什么？请原样给出那几个英文单词。',
        sessionId,
        { attachmentVersionIds: [attachmentId] }
      );
      const output = answer.output.toLowerCase();
      expect(
        output.includes('download') && output.includes('report'),
        'S3 vision answer does not carry the pixel-only text "download report": ' +
          answer.output.slice(0, 300)
      );
      return {
        frameBytes: Number(frame.size_bytes),
        attachmentId,
        outputExcerpt: answer.output.slice(0, 200)
      };
    });

  // S4 — steer annotations reach the live model ([target annotations] supplement).
  if (scenarioFilter.includes('annotation-supplement'))
    await record('annotation-supplement', async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const outcome = await (async () => {
          const windowStart = new Date();
          const knownResources = (await listBrowserResources(cookie)).map(
            (resource) => resource.id
          );
          const sessionId = await submitTurn(
            cookie,
            toolModelId,
            '用 browser 工具打开 ' +
              siteUrl +
              ' ，然后逐个列出页面上所有可交互元素的角色和名称。不要点击任何东西。'
          );
          const live = await waitFor(() => liveRunOf(cookie, sessionId), 'a live run', 60000);
          const resource = await waitFor(
            () => nextBrowserResource(cookie, knownResources, windowStart),
            "this turn's browser resource",
            60000
          );
          const observation = await observe(cookie, resource.id);
          const link = nodeOf(observation, 'link', 'download report');
          // The ZULU code exists ONLY in the annotation note — the steer text
          // asks the question but never reveals the mapping.
          const code = 'ZULU-' + randomBytes(2).toString('hex').toUpperCase();
          const draft = await inject('POST', '/api/v1/session-drafts', { cookie, payload: {} });
          const steered = await inject('POST', '/api/v1/session-inputs', {
            cookie,
            payload: {
              submissionToken: draft.json().submissionToken,
              sessionId,
              kind: 'steer',
              targetRunId: live.runId,
              content: {
                text:
                  '补充指示：请结合随附的目标标注，在最终回答中说明标注里代号 ' +
                  code +
                  ' 对应的元素是什么（角色和名称）。',
                annotations: [
                  {
                    resourceId: resource.id,
                    targetRef: link.targetRef,
                    observationId: link.observationId,
                    revision: link.revision,
                    note: code + '：此元素是页面上的下载链接（download report）。'
                  }
                ]
              }
            }
          });
          // 202 only for disposition==='scheduled'; steer answers 200 with
          // disposition steer_pending (sessions.ts submit route) — both mean
          // accepted, and the steer ROW below is the durable proof either way.
          expect(
            steered.statusCode === 200 || steered.statusCode === 202,
            'steer submit failed: ' + steered.body
          );
          const run = await settle(cookie, sessionId, 'annotation-supplement');
          const output = String(run.output ?? '');
          const lower = output.toLowerCase();
          const steerRow = (
            await pool.query(
              `SELECT status, content FROM session_inputs WHERE session_id=$1 AND kind='steer' ORDER BY input_seq DESC LIMIT 1`,
              [sessionId]
            )
          ).rows[0];
          expect(steerRow, 'S4 wrote no steer input row');
          expect(
            JSON.stringify(steerRow.content).includes(code),
            'S4 steer row lost the annotation block'
          );
          if (
            !lower.includes(code.toLowerCase()) ||
            !(lower.includes('download') || output.includes('下载'))
          )
            return { attempt, missed: true, output: output.slice(0, 300) };
          return {
            attempt,
            code,
            steerStatus: steerRow.status,
            outputExcerpt: output.slice(0, 200)
          };
        })();
        if (!outcome.missed) return outcome;
        if (attempt === 2)
          throw Error('S4 model answer never used the annotation supplement: ' + outcome.output);
      }
    });

  // S5 — human takeover lands MID-RUN on the live page.
  if (scenarioFilter.includes('human-takeover'))
    await record('human-takeover', async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const outcome = await (async () => {
          const echo = 'human-echo-' + randomBytes(3).toString('hex');
          const windowStart = new Date();
          const knownResources = (await listBrowserResources(cookie)).map(
            (resource) => resource.id
          );
          const sessionId = await submitTurn(
            cookie,
            toolModelId,
            // 规定性 prompt（run 14-20-03 教训：同 S2 的表单自循环——24 请求
            // 588K tokens 仍在打转，姓名写入 120s 未现）。逐步指令约束为
            // 一次开页→一次填写→一次点击→一次读取。
            '用 browser 工具按以下精确步骤执行，每步只做一次：' +
              '第1步 browser.open 打开 ' +
              siteUrl +
              ' ；' +
              '第2步 browser.act 把“姓名”输入框的值设为 agent-alpha，只填写一次；' +
              '第3步 browser.act 点击“提交”按钮，只点击一次；' +
              '第4步 browser.read 读取页面，在回答中报告状态区域显示的英文单词。' +
              '禁止：反复读取页面、重复填写输入框、重复点击按钮、重新打开页面。'
          );
          await waitFor(() => liveRunOf(cookie, sessionId), 'a live run', 60000);
          const resource = await waitFor(
            () => nextBrowserResource(cookie, knownResources, windowStart),
            "this turn's browser resource",
            60000
          );
          // Wait until the MODEL's own write landed, so the human write is the
          // last one on the field and survives the remaining agent steps.
          await waitFor(
            async () => {
              const observation = await observe(cookie, resource.id);
              const field = nodeOf(observation, 'textbox', '姓名');
              return (field.node.valuePreview ?? '').includes('agent-alpha');
            },
            "the model's 姓名 write",
            120000
          );
          const taken = await interaction(cookie, 'POST', resource.id + '/takeover', {});
          if (taken.statusCode !== 200)
            return { attempt, missed: true, output: 'takeover: ' + taken.body };
          const token = (
            await interaction(cookie, 'POST', resource.id + '/controller-token', {})
          ).json().controllerToken;
          const fresh = await observe(cookie, resource.id);
          const field = nodeOf(fresh, 'textbox', '姓名');
          const set = await interaction(cookie, 'POST', resource.id + '/action', {
            controllerToken: token,
            action: {
              kind: 'set_text',
              target: {
                observationId: field.observationId,
                targetRef: field.targetRef,
                revision: field.revision
              },
              text: echo,
              mode: 'replace'
            }
          });
          if (set.statusCode !== 200 || set.json().receipt?.execution !== 'completed')
            return { attempt, missed: true, output: 'human action: ' + set.body.slice(0, 200) };
          const resumed = await interaction(cookie, 'POST', resource.id + '/resume', {});
          if (resumed.statusCode !== 200)
            return { attempt, missed: true, output: 'resume: ' + resumed.body };
          await settle(cookie, sessionId, 'human-takeover');
          const verify = await submitSettled(
            cookie,
            toolModelId,
            '读取姓名输入框当前的值，原样报告。',
            sessionId
          );
          if (!verify.output.includes(echo))
            return {
              attempt,
              missed: true,
              output: 'verify answer lacked ' + echo + ': ' + verify.output.slice(0, 200)
            };
          return { attempt, echo, outputExcerpt: verify.output.slice(0, 200) };
        })();
        if (!outcome.missed) return outcome;
        if (attempt === 2)
          throw Error('S5 takeover never landed deterministically: ' + outcome.output);
      }
    });

  // S6 — fix loop: model detects, script repairs via project files CAS +
  // re-materialization, model re-verifies on the fixed page.
  if (scenarioFilter.includes('fix-loop'))
    await record('fix-loop', async () => {
      const project = (
        await inject('POST', '/api/v1/projects', {
          cookie,
          payload: {
            name: 'real-model-fix-loop',
            description: 'fix-loop 验收',
            commandKey: 'fix-loop'
          }
        })
      ).json().project;
      const write = await inject('POST', '/api/v1/projects/' + project.id + '/files/write', {
        cookie,
        payload: { path: 'index.html', content: BUGGY_HTML, expectedVersion: 0 }
      });
      expect(write.statusCode < 300, 'initial files/write failed: ' + write.body);
      const fileVersion = write.json().file.version;
      // Materialize + git baseline; then attach the static site to the tree.
      const workspace = await inject('GET', '/api/v1/projects/' + project.id + '/workspace', {
        cookie
      });
      expect(workspace.statusCode === 200, 'workspace materialize failed: ' + workspace.body);
      const tenantDir = readdirSync(projectsRoot).find((entry) =>
        existsSync(resolve(projectsRoot, entry, project.id))
      );
      expect(tenantDir, 'materialized project directory not found under ' + projectsRoot);
      fixSiteRoot = resolve(projectsRoot, tenantDir, project.id);

      const before = await submitSettled(
        cookie,
        toolModelId,
        // 规定性 prompt（同 S2/S5 教训）+ 慢 provider 宽限：run 14-20-03 的
        // S6 修复轮 14 请求/417K tokens 仍在推进时撞了 360s 全局 deadline。
        '用 browser 工具按以下精确步骤执行，每步只做一次：' +
          '第1步 browser.open 打开 ' +
          fixSiteUrl +
          ' ；' +
          '第2步 browser.act 点击“提交”按钮，只点击一次；' +
          '第3步 browser.read 读取页面，在回答中只报告状态区域显示的英文单词。' +
          '禁止：重复点击、重复读取、重新打开页面。',
        undefined,
        { deadlineMs: slowRunDeadlineMs }
      );
      expect(
        !before.output.includes('submitted'),
        'S6 buggy page already reported submitted — bug did not reproduce: ' +
          before.output.slice(0, 300)
      );
      expect(
        before.output.includes('idle'),
        'S6 model did not report the idle status word: ' + before.output.slice(0, 300)
      );

      // The repair: CAS write + re-materialize + diff evidence.
      const fix = await inject('POST', '/api/v1/projects/' + project.id + '/files/write', {
        cookie,
        payload: { path: 'index.html', content: FIXED_HTML, expectedVersion: fileVersion }
      });
      expect(fix.statusCode < 300, 'fix files/write (CAS) failed: ' + fix.body);
      expect(fix.json().file.version === fileVersion + 1, 'CAS version did not advance');
      const remat = await inject('GET', '/api/v1/projects/' + project.id + '/workspace', {
        cookie
      });
      expect(remat.statusCode === 200, 're-materialize failed: ' + remat.body);
      const diff = await inject(
        'GET',
        '/api/v1/projects/' + project.id + '/workspace/diff?path=index.html',
        { cookie }
      );
      expect(diff.statusCode === 200, 'diff failed: ' + diff.body);
      expect(
        diff.json().patch.includes('submitReport'),
        'workspace diff does not show the bug fix'
      );

      const after = await submitSettled(
        cookie,
        toolModelId,
        '页面代码已经修复。按以下精确步骤执行，每步只做一次：' +
          '第1步 browser.open 重新打开 ' +
          fixSiteUrl +
          ' ；' +
          '第2步 browser.act 点击“提交”按钮，只点击一次；' +
          '第3步 browser.read 读取页面，在回答中只报告状态区域现在显示的英文单词。' +
          '禁止：重复点击、重复读取、重新打开页面。',
        before.sessionId,
        { deadlineMs: slowRunDeadlineMs }
      );
      expect(
        after.output.includes('submitted'),
        'S6 fixed page did not report submitted: ' + after.output.slice(0, 300)
      );
      return {
        projectId: project.id,
        beforeExcerpt: before.output.slice(0, 120),
        afterExcerpt: after.output.slice(0, 120)
      };
    });

  boundaries.push(
    'real provider calls: ' +
      providerKey +
      ' @ ' +
      providerBaseUrl +
      ' (apiKey sealed in the isolated schema only; never logged)'
  );
  boundaries.push(
    'personal providers carry no catalog pricing — usage_events.cost_micros is NULL; tokens are reported, costs are not fabricated'
  );
  boundaries.push(
    'caps are script-side (poll usage_events/agent_calls + POST /runs/:id/cancel), not a server-side budget'
  );
  boundaries.push(
    'S4/S5 depend on live-run windows; each retries once internally, a second miss fails the scenario honestly'
  );
  boundaries.push(
    'this is the 指令① small sample (6 scenarios), not the WP14 24-task × 5-run matrix'
  );

  // Scenarios done — stop the approval pump before the manifest accounts usage.
  pumpStopped = true;
  await approvalPump;
}

// ---- manifest + final cleanup ---------------------------------------------------
// Totals are read BEFORE close() ends the pool (the schema is dropped inside).
const totals = await pool
  ?.query(
    `SELECT count(*)::int AS requests,
            coalesce(sum(prompt_tokens),0)::int AS "promptTokens",
            coalesce(sum(completion_tokens),0)::int AS "completionTokens",
            coalesce(sum(total_tokens),0)::int AS "totalTokens",
            count(cost_micros)::int AS "pricedRows"
     FROM usage_events`
  )
  .then((query) => query.rows[0])
  .catch(() => undefined);
await close();
const manifest = {
  schema: 'browser-computer-use-real-model/1',
  at: new Date().toISOString(),
  provider: { key: providerKey, baseUrl: providerBaseUrl, toolModel, visionModel },
  caps: { maxCallsPerRun, maxTotalRequests, maxTotalTokens, runDeadlineMs },
  scenarios: results.map((entry, index) => ({ ...entry, usage: scenarioUsage[index] })),
  totals: totals ?? { requests: 0 },
  boundaries,
  cleanup
};
mkdirSync(manifestDir, { recursive: true });
const manifestPath = resolve(
  manifestDir,
  'browser-computer-use-real-model-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'
);
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
const failed = results.filter((entry) => entry.status === 'fail');
console.log(
  JSON.stringify({
    manifest: manifestPath,
    failed: failed.length,
    passed: results.length - failed.length,
    totals: manifest.totals,
    cleanup
  })
);
if (failed.length || orphans.length) {
  for (const entry of failed) console.error('FAILED ' + entry.id + ': ' + (entry.error ?? ''));
  process.exitCode = 1;
}
