// Real model through the existing authorized gateway, closed mobile bundle,
// isolated SQLite and ephemeral AES-GCM key. No model response substitutes.
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createCipheriv, createDecipheriv, randomBytes, webcrypto } from 'node:crypto';
import {
  adoptTrustedBundle,
  TRUSTED_HOST_ABI
} from '../../apps/mobile/host/trusted-engine-host.ts';
import { NodeSqliteBinding } from '../../tests/helpers/mobile-sqlite-binding.ts';
import { openConnectedCodingModel } from './connected-coding-model.ts';
const evidence = resolve(process.argv[2] ?? '.local/mobile-model-setup-real');
const root = await mkdtemp(join(tmpdir(), 'keeco-mobile-model-'));
const report = {
  passed: false,
  cleaned: false,
  realModel: true,
  checks: [],
  calls: [],
  errors: []
};
const timers = new Map(),
  jobs = new Map();
let sequence = 0,
  sink,
  host,
  binding,
  relay;
const emit = (event) => setImmediate(() => sink?.([event]));
const key = randomBytes(32);
const secrets = {
  seal(plaintext) {
    const nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, nonce);
    return Buffer.concat([
      nonce,
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
      cipher.getAuthTag()
    ]).toString('base64');
  },
  open(reference) {
    const bytes = Buffer.from(reference, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString(
      'utf8'
    );
  }
};
const facilities = {
  crypto: {
    randomBytes: (length) => [...randomBytes(length)],
    getRandomValues: (bytes) => webcrypto.getRandomValues(bytes),
    sha256Hex: (text) => createHash('sha256').update(text).digest('hex'),
    randomUrlSafeToken: () => randomBytes(32).toString('base64url')
  },
  clock: { now: () => Date.now() },
  secrets,
  async: {
    setSink(value) {
      sink = value;
    }
  },
  timers: {
    start(kind, ms) {
      const id = ++sequence;
      const handle = (kind === 'interval' ? setInterval : setTimeout)(
        () => emit({ kind: 'timer', id }),
        ms
      );
      timers.set(id, handle);
      return id;
    },
    clear(id) {
      clearTimeout(timers.get(id));
      clearInterval(timers.get(id));
      timers.delete(id);
    }
  },
  http: {
    open(request) {
      const jobId = ++sequence,
        controller = new AbortController();
      const job = { controller };
      jobs.set(jobId, job);
      job.response = fetch(
        request.url.replace('https://mobile-acceptance.invalid/v1', relay.baseUrl),
        {
          method: request.method,
          headers: request.headers,
          ...(request.body == null ? {} : { body: request.body }),
          signal: controller.signal
        }
      )
        .then((response) => {
          job.reader = response.body?.getReader();
          emit({
            kind: 'http_headers',
            jobId,
            status: response.status,
            headers: Object.fromEntries(response.headers)
          });
          return response;
        })
        .catch(() => {
          emit({ kind: 'http_error', jobId, code: 'network' });
        });
      return { jobId };
    },
    read(jobId) {
      const job = jobs.get(jobId);
      void job.response
        .then(async () => {
          const chunk = await job.reader?.read();
          if (!chunk || chunk.done) {
            emit({ kind: 'http_end', jobId });
            jobs.delete(jobId);
          } else
            emit({ kind: 'http_chunk', jobId, b: Buffer.from(chunk.value).toString('latin1') });
        })
        .catch(() => emit({ kind: 'http_error', jobId, code: 'network' }));
    },
    cancel(jobId) {
      jobs.get(jobId)?.controller.abort();
      jobs.delete(jobId);
    }
  }
};
const invoke = async (entry, payload = null) => {
  const settlement = await host.invoke(entry, payload, { deadlineMs: 40_000 });
  assert.ok(settlement.ok, `${entry}: ${JSON.stringify(settlement.failure)}`);
  assert.notEqual(settlement.result?.ok, false, `${entry}: ${JSON.stringify(settlement.result)}`);
  return settlement.result;
};
const open = async () => {
  const context = createContext(Object.create(null));
  runInContext(await readFile('apps/mobile/dist-trusted/trusted-identity.js', 'utf8'), context);
  binding = new NodeSqliteBinding(
    join(root, 'data.sqlite3'),
    new DatabaseSync(join(root, 'data.sqlite3'))
  );
  host = adoptTrustedBundle(runInContext('keecoTrusted', context), TRUSTED_HOST_ABI, {
    setTimeout,
    clearTimeout
  }).host;
  await host.engine.initialize({
    facilities: { ...facilities, sqlite: binding },
    settings: { sessionTtlMs: 600_000, rememberMeTtlMs: 600_000 }
  });
  await invoke('account.bootstrap');
};
await mkdir(evidence, { recursive: true });
try {
  await open();
  const firstProjection = JSON.parse(JSON.stringify(await invoke('runtime.ui.snapshot', null)));
  assert.deepEqual(firstProjection.bindings.map(row => row.pluginKey).sort(), ['keeco.meeting', 'keeco.memory']);
  assert.ok(firstProjection.bindings.every(row => row.active && row.generation));
  assert.deepEqual(JSON.parse(JSON.stringify(await invoke('runtime.ui.snapshot', null))), firstProjection);
  assert.equal((await invoke('model.check', {})).status, 'empty');
  report.checks.push('empty default is empty');
  relay = await openConnectedCodingModel(
    join(homedir(), '.keeco-dev'),
    process.argv[3] ?? 'sophnet/qwen3.7-max',
    { maxOutputTokens: 512 }
  );
  const { provider } = await invoke('model.provider.save', {
    providerKey: 'mobile-setup',
    name: 'Isolated model setup',
    baseUrl: 'https://mobile-acceptance.invalid/v1',
    apiKey: relay.apiKey
  });
  const directory = await invoke('model.provider.discover', {
    providerId: provider.id,
    protocol: 'openai.chat'
  });
  assert.ok(directory.data.length);
  const upstreamModelId = directory.data[0].id;
  const { model } = await invoke('model.model.save', {
    providerId: provider.id,
    modelId: 'mobile-setup',
    upstreamModelId,
    protocol: 'openai.chat',
    displayName: upstreamModelId
  });
  assert.equal(model.upstreamModelId, upstreamModelId);
  const [first, duplicate] = await Promise.all([
    invoke('model.check', { modelId: model.id }),
    invoke('model.check', { modelId: model.id })
  ]);
  assert.equal(first.status, 'available');
  assert.equal(duplicate.status, 'available');
  assert.equal(relay.calls.length, 1, 'concurrent checks coalesce');
  await invoke('model.default.save', { defaultModelId: model.id });
  const update = await invoke('model.model.save', {
    id: model.id,
    providerId: provider.id,
    modelId: 'mobile-setup',
    upstreamModelId,
    protocol: 'openai.chat',
    displayName: upstreamModelId
  });
  assert.equal(update.model.id, model.id);
  report.checks.push(
    'discovery, actual upstream ID, real check, duplicate check coalescing, default save and retry update'
  );
  await host.engine.close();
  binding.close();
  for (const id of timers.keys()) facilities.timers.clear(id);
  await open();
  const reopenedProjection = JSON.parse(JSON.stringify(await invoke('runtime.ui.snapshot', null)));
  assert.deepEqual(reopenedProjection.bindings.map(row => row.pluginKey).sort(), ['keeco.meeting', 'keeco.memory']);
  assert.ok(reopenedProjection.bindings.every(row => row.active && row.generation !== firstProjection.bindings.find(before => before.pluginKey === row.pluginKey).generation));
  report.checks.push('real Cordis memory/meeting projection is stable within the host and replaced after reopen');
  assert.equal((await invoke('model.default.get')).defaultModelId, model.id);
  assert.equal((await invoke('model.check', {})).status, 'available');
  await invoke('model.provider.save', { providerId: provider.id, status: 'disabled' });
  assert.equal((await invoke('model.check', {})).status, 'unavailable');
  report.checks.push(
    'restart preserves default; real check after restart; disabled provider remains unavailable'
  );
  report.calls = relay.calls;
  assert.ok(report.calls.every((call) => call.status === 'succeeded' && call.billingReceipts > 0));
  report.passed = true;
} catch (error) {
  report.errors.push(error.message);
  process.exitCode = 1;
} finally {
  await host?.engine.close().catch(() => {});
  binding?.close();
  for (const id of timers.keys()) facilities.timers.clear(id);
  for (const id of jobs.keys()) facilities.http.cancel(id);
  await relay?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
