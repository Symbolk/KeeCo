import { verifyImport } from './session-coding-import.js';
/** Run an ordinary local conversation using the selected enterprise model.
 * Only the user's request and ordinary repository contents are visible to it. */
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/src/config-bootstrap.js';
import { randomBytes } from 'node:crypto';
import {
  appendFile,
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  realpath,
  rm,
  cp,
  readdir
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { createLocalCodeSandbox, createNativeCodeSandbox } from '@keeco/execution-plane';
import { openConnectedCodingModel } from './connected-coding-model.js';
import { tasks, filesFor, type Task } from './session-coding-tasks.js';

const task = process.argv[2] as Task;
assert(Object.hasOwn(tasks, task), 'pass create, feature, bug or resume');
const source = process.env.ACCEPTANCE_CONNECTED_DATA_ROOT;
assert(source, 'pass ACCEPTANCE_CONNECTED_DATA_ROOT');
const output = resolve(process.argv[3] ?? '.local/session-coding');
await mkdir(output, { recursive: true, mode: 0o700 });
const evidence = await mkdtemp(join(output, task + '-'));
const provider = await openConnectedCodingModel(source, process.env.ACCEPTANCE_MODEL_ID, {
  ...(process.env.ACCEPTANCE_CONTROL_ROOT
    ? { controlRoot: process.env.ACCEPTANCE_CONTROL_ROOT }
    : {}),
  requireContextLength: false
});
const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-basic-')));
const repository = join(root, 'work');
await mkdir(repository);
const initial = filesFor(task);
const report = {
  task,
  objective: tasks[task],
  model: provider.model.name,
  sessionId: '',
  runId: '',
  status: '',
  goalId: '',
  runIds: [] as string[],
  passed: false,
  receipts: [] as unknown[],
  independentDigest: null as string | null,
  verified: [] as string[],
  calls: provider.calls,
  failure: ''
};
let browser: Browser | undefined;
let cancel: (() => Promise<unknown>) | undefined;
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
const native =
  process.env.ACCEPTANCE_CODING_SANDBOX === 'native' ||
  (process.env.ACCEPTANCE_CODING_SANDBOX !== 'docker' &&
    ['darwin', 'linux'].includes(process.platform));
const sandbox = native ? createNativeCodeSandbox() : createLocalCodeSandbox();
const run = (directory: string, command: string[], expectedSourceDigest?: string) =>
  sandbox.run({
    directory,
    command,
    cwd: '',
    timeoutMs: 45000,
    ...(expectedSourceDigest ? { expectedSourceDigest } : {}),
    signal: AbortSignal.timeout(60000)
  });
try {
  for (const [name, content] of Object.entries(initial)) {
    await mkdir(dirname(join(repository, name)), { recursive: true });
    await writeFile(join(repository, name), content);
  }
  if (task !== 'create') assert.equal((await run(repository, ['npm', 'test'])).exitCode, 0);
  const key = randomBytes(32);
  const port = await allocateLoopbackPort();
  const origin = 'http://127.0.0.1:' + port;
  const openHost = () =>
    startPersonalLocal(
      configSchema.parse({
        server: { port },
        personal: { dataRoot: join(root, 'data'), codingSandbox: native ? 'native' : 'docker' },
        artifacts: { directory: join(root, 'attachments') },
        identity: { mode: 'local-default', localOrigin: origin, cookieName: 'basic_coding' },
        logging: { level: task === 'resume' ? 'warn' : 'error' }
      }),
      {
        staticRoot: resolve('dist/client'),
        admissionRuns: true,
        hostKey: {
          id: 'basic-coding',
          state: async () => 'available',
          current: async () => ({ keyId: 'basic-coding', key }),
          historical: async () => null,
          close: async () => {},
          chooseProjectDirectory: async () => repository
        }
      }
    );
  host = await openHost();
  const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'basic-coding' });
  const api = async <T>(url: string, payload?: object, expected = 200): Promise<T> => {
    const res = await host!.app.inject({
      url,
      method: payload ? 'POST' : 'GET',
      headers: { host: new URL(origin).host, origin, cookie: 'basic_coding=' + boot.token },
      ...(payload ? { payload } : {})
    });
    assert.equal(
      res.statusCode,
      expected,
      url +
        ' ' +
        (res.statusCode === expected ? '' : (res.json()?.error?.message ?? res.json()?.error?.code))
    );
    return res.json();
  };
  cancel = () => api('/api/v1/runs/' + report.runId + '/cancel', {});
  const p = await api<{ data: { id: string } }>(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'basic',
      name: 'Basic coding',
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    },
    201
  );
  const m = await api<{ data: { id: string } }>(
    '/api/v1/models?scope=own',
    {
      providerId: p.data.id,
      modelId: 'isolated-coding',
      upstreamModelId: 'isolated-coding',
      name: provider.model.name,
      protocol: 'openai.chat'
    },
    201
  );
  await api('/api/v1/models/update?scope=own&id=' + m.data.id, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: 4096,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'basic-coding',
          controls: [],
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit'
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: m.data.id });
  browser = await chromium.launch();
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1440, height: 960 }
  });
  await context.addCookies([{ url: origin, name: 'basic_coding', value: boot.token }]);
  const page = await context.newPage();
  await page.goto(origin + '/session');
  await page.getByRole('button', { name: /打开扩展菜单|Open extensions menu/ }).click();
  await page.getByRole('button', { name: /访问本地文件夹|Access local folder/ }).click();
  await page.waitForURL(/\/session\/[a-f0-9-]{36}/);
  const sessionId = new URL(page.url()).pathname.split('/').at(-1)!;
  report.sessionId = sessionId;
  const { folder } = await api<{ folder: { id: string; path: string } }>(
    '/api/v1/sessions/' + sessionId + '/coding-folder'
  );
  assert.equal(folder.path, repository);
  type GoalView = { id: string; status: string; revision: number };
  const goalsUrl = '/api/v1/sessions/' + sessionId + '/goals';
  async function goal() {
    const { goals } = await api<{ goals: GoalView[] }>(goalsUrl);
    return goals.find((g) => g.id === report.goalId)!;
  }
  let interrupted = false;
  let interruptedRunId = '';
  const editMarker = '// User-maintained compatibility note: preserve historical IDs.';
  if (task === 'resume') {
    const draft = await api<{ submissionToken: string; draftId: string }>(
      '/api/v1/session-drafts',
      {},
      201
    );
    // Use the ordinary Plan mode on the same requirement, then continue its accepted
    // input as a Goal. This gives compaction an actual finished planning turn.
    const planDraft = await api<{ submissionToken: string }>('/api/v1/session-drafts', {}, 201);
    const planned = await api<{ inputId: string; inputSeq: number; runId?: string }>(
      '/api/v1/session-inputs',
      {
        sessionId,
        submissionToken: planDraft.submissionToken,
        kind: 'advance',
        text: tasks[task],
        modelId: m.data.id,
        executionOptions: { taskMode: 'plan' }
      },
      202
    );
    let planId = planned.runId,
      planStatus = '';
    const planDeadline = Date.now() + 5 * 60000;
    while (Date.now() < planDeadline) {
      planId ??= (await api<{ session: { mainRunId?: string } }>('/api/v1/sessions/' + sessionId))
        .session.mainRunId;
      if (planId) {
        planStatus = (await host.runs!.store.getRun(planId))?.status ?? '';
        if (['succeeded', 'failed', 'canceled'].includes(planStatus)) break;
        const { approvals } = await api<{
          approvals: {
            actionable: boolean;
            status: string;
            capabilityId: string;
            callId: string;
            requestDigest: string;
          }[];
        }>('/api/v1/runs/' + planId + '/approvals');
        for (const a of approvals.filter((a) => a.actionable && a.status === 'pending')) {
          assert(
            [
              'project.files.read',
              'project.files.list',
              'project.files.glob',
              'project.files.search',
              'project.git.status'
            ].includes(a.capabilityId)
          );
          await api(
            '/api/v1/genui/runs/' + planId + '/permissions/' + encodeURIComponent(a.callId),
            { decision: 'approved', requestDigest: a.requestDigest }
          );
        }
      }
      await delay(500);
    }
    assert.equal(planStatus, 'succeeded');
    report.verified.push('completed planning turn on the same user requirement');
    // A Plan can finish by asking for clarification. Reaffirm the original user
    // requirement without giving the coding Run any implementation clues.
    const pending = await api<{ questions: { questionId: string; blocking: string }[] }>(
      '/api/v1/sessions/' + sessionId + '/questions?status=asked'
    );
    for (const question of pending.questions.filter((q) => q.blocking === 'run'))
      await api(
        '/api/v1/sessions/' + sessionId + '/questions/' + question.questionId + '/answers',
        { answer: tasks[task], followUp: false }
      );

    const sourceDraft = await api<{ submissionToken: string }>('/api/v1/session-drafts', {}, 201);
    const goalSource = await api<{ inputId: string; inputSeq: number }>(
      '/api/v1/session-inputs',
      {
        sessionId,
        submissionToken: sourceDraft.submissionToken,
        kind: 'context',
        text: tasks[task]
      },
      200
    );
    const created = await api<{ goal: GoalView }>(
      goalsUrl,
      {
        creationToken: draft.submissionToken,
        draftId: draft.draftId,
        objective: tasks[task],
        sourceInput: { inputId: goalSource.inputId, inputSeq: goalSource.inputSeq },
        execution: { modelId: m.data.id },
        nextWake: new Date().toISOString(),
        quota: { maxWakes: 8 },
        continuationPolicy: { intervalMs: 4000 }
      },
      201
    );
    report.goalId = created.goal.id;
  } else {
    const input = page.locator('.agent-input-composer:visible textarea:visible').first();
    await page.getByTitle(repository, { exact: true }).waitFor();
    await input.fill(tasks[task]);
    const [response] = await Promise.all([
      page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/v1/session-inputs' &&
          res.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /^(发送|发送消息|Send message|Send)$/i }).click()
    ]).catch(async (error: Error) => {
      await writeFile(join(evidence, 'composer.txt'), await page.locator('body').innerText(), {
        mode: 0o600
      });
      throw error;
    });
    assert.equal(response.status(), 202);
    const body = response.request().postDataJSON();
    assert.equal(body.text, tasks[task]);
    assert(!body.projectId && !body.skills?.length && !body.plugins?.length && !body.externalAgent);
    report.verified.push(
      'browser folder chooser and ordinary composer, only user requirement submitted'
    );
  }
  const until = Date.now() + 15 * 60_000;
  while (Date.now() < until) {
    const { session } = await api<{ session: { mainRunId?: string; projectId?: string } }>(
      '/api/v1/sessions/' + sessionId
    );
    assert(!session.projectId);
    if (session.mainRunId) {
      report.runId = session.mainRunId;
      if (!report.runIds.includes(report.runId)) report.runIds.push(report.runId);
      const r = await host.runs!.store.getRun(report.runId);
      report.status = r?.status ?? 'pending';
      if (task === 'resume') {
        const current = await goal();
        if (current.status === 'complete') {
          assert(interrupted && report.runId !== interruptedRunId);
          break;
        }
        assert.equal(current.status, 'active', 'unexpected goal state ' + current.status);
        if (!interrupted) {
          const sources = Object.keys(initial)
            .filter((p) => p.endsWith('.mjs'))
            .filter((p) => !p.startsWith('test/'));
          let changed = '';
          for (const path of sources)
            if ((await readFile(join(repository, path), 'utf8')) !== initial[path]) {
              changed = path;
              break;
            }
          if (changed) {
            const ctl = goalsUrl + '/' + current.id + '/control';
            interruptedRunId = report.runId;
            await api(ctl, { expectedRevision: current.revision, status: 'paused' });
            if (['pending', 'running'].includes(report.status)) await cancel!();
            await host.close();
            await appendFile(join(repository, changed), '\n' + editMarker + '\n');
            host = await openHost();
            const rebound = await api<{ folder: { id: string } }>(
              '/api/v1/sessions/' + sessionId + '/coding-folder'
            );
            assert.equal(rebound.folder.id, folder.id);
            let compacted = false;
            let lastCompaction = '';
            for (let attempt = 0; attempt < 40 && !compacted; attempt++) {
              const res: { statusCode: number; body: string; json(): { status?: string } } =
                await host.app.inject({
                  method: 'POST',
                  url: '/api/v1/sessions/' + sessionId + '/context/compact/automatic',
                  headers: {
                    host: new URL(origin).host,
                    origin,
                    cookie: 'basic_coding=' + boot.token
                  },
                  payload: { modelId: m.data.id }
                });
              lastCompaction = res.statusCode + ' ' + res.body;
              if (res.statusCode === 200) {
                assert.equal(res.json().status, 'compacted', res.body);
                compacted = true;
              } else if (res.statusCode === 409 || res.statusCode === 400) await delay(500);
              else throw Error('compaction ' + res.statusCode + ' ' + res.body);
            }
            assert(compacted, 'no committed compaction after restart: ' + lastCompaction);
            const paused = await goal();
            await api(ctl, { expectedRevision: paused.revision, status: 'active' });
            report.verified.push(
              'persisted edit, host restart, folder reauthorization, real compaction and resumed goal'
            );
            interrupted = true;
            continue;
          }
        }
        if (!['pending', 'running', 'canceling'].includes(report.status)) {
          await delay(350);
          continue;
        }
      } else if (!['pending', 'running', 'canceling'].includes(report.status)) break;
      const { approvals } = await api<{
        approvals: {
          actionable: boolean;
          status: string;
          capabilityId: string;
          callId: string;
          requestDigest: string;
          arguments?: { httpsHosts?: unknown; projectId?: string; fileRootId?: string };
        }[];
      }>('/api/v1/runs/' + report.runId + '/approvals');
      for (const a of approvals.filter((x) => x.status === 'pending' && x.actionable)) {
        const scopedShell =
          a.capabilityId === 'project.shell.run' &&
          a.arguments &&
          !a.arguments.httpsHosts &&
          (a.arguments.fileRootId ?? a.arguments.projectId) === folder.id;
        assert(
          scopedShell ||
            [
              'project.files.list',
              'project.files.read',
              'project.files.glob',
              'project.files.search',
              'project.files.write',
              'project.files.edit',
              'project.files.mkdir',
              'project.process.run'
            ].includes(a.capabilityId),
          'unexpected approval ' + a.capabilityId
        );
        await api(
          '/api/v1/genui/runs/' + report.runId + '/permissions/' + encodeURIComponent(a.callId),
          { decision: 'approved', requestDigest: a.requestDigest }
        );
      }
    }
    await delay(750);
  }
  if (task === 'resume') {
    assert.equal((await goal()).status, 'complete');
    assert(interrupted && report.runId !== interruptedRunId);
    const texts = await Promise.all(
      Object.keys(initial)
        .filter((p) => p.endsWith('.mjs'))
        .map((p) => readFile(join(repository, p), 'utf8'))
    );
    assert(
      texts.some((t) => t.includes(editMarker)),
      'concurrent user edit disappeared'
    );
  }
  const owner = (await host.owners.current())!;
  const actor = { tenantId: owner.tenantId, userId: owner.userId };
  const { workspaceExecution, workspaceFiles } = host.runtime.context;
  const review = await workspaceExecution.review(actor, folder.id, {});
  report.receipts = review.executions;
  const items = await api('/api/v1/sessions/' + sessionId + '/items?limit=100');
  await writeFile(join(evidence, 'session.json'), JSON.stringify(items, null, 2), { mode: 0o600 });
  assert.equal(report.status, 'succeeded');
  const entries = await readdir(repository, { recursive: true });
  const tests = entries.filter((s) =>
    /\.(?:test|spec)\.[cm]?js$|(?:^|\/)(?:test|tests)\/.*\.[cm]?js$/.test(s)
  );
  assert(tests.length, 'missing automated tests');
  const manifest = JSON.parse(
    await readFile(join(repository, 'package.json'), 'utf8').catch(() => '{}')
  );
  const suite = manifest.scripts?.test ? ['npm', 'test'] : ['node', '--test'];
  const finalSource = await workspaceFiles.snapshot(actor, folder.id);
  const passed = await run(repository, suite, finalSource.digest);
  assert.equal(passed.verifiedSourceDigest, finalSource.digest);
  report.independentDigest = finalSource.digest;
  assert.equal(passed.exitCode, 0, passed.stderr.text);
  assert(
    review.executions.some(
      (x) =>
        (!native || x.sandboxBackend === sandbox.backend) &&
        x.sourceCurrent &&
        x.result?.verifiedSourceDigest === x.sourceDigest &&
        x.sourceDigest === report.independentDigest &&
        x.result?.exitCode === 0 &&
        ((x.command[0] === 'node' && x.command[1] === '--test') ||
          (x.command[0] === 'npm' &&
            (x.command[1] === 'test' || (x.command[1] === 'run' && x.command[2] === 'test'))))
    ),
    'model did not run successful tests on final source'
  );
  report.verified.push('model verified current source; independent test suite passed');
  if (task === 'resume') {
    const check = await run(repository, ['node', '-e', verifyImport], finalSource.digest);
    assert.equal(check.verifiedSourceDigest, finalSource.digest);
    assert.equal(check.exitCode, 0, check.stderr.text);
  } else await verifyBehavior(task, repository, manifest, entries, finalSource.digest);
  report.verified.push('independent public CLI cases passed');
  if (task !== 'create') {
    const baseline = join(root, 'baseline');
    await cp(repository, baseline, { recursive: true });
    for (const [name, content] of Object.entries(initial))
      if (!tests.includes(name)) await writeFile(join(baseline, name), content);
    const regression = await run(
      baseline,
      task === 'resume' ? ['node', '-e', verifyImport] : suite
    );
    assert.notEqual(regression.exitCode, 0, 'new tests must detect missing behavior');
    assert.notEqual(regression.exitCode, null);
    report.verified.push(
      task === 'resume'
        ? 'independent interrupted-import assertion failed against original implementation'
        : 'new tests failed against original implementation'
    );
  }
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (
    report.runId &&
    host?.runs &&
    ['pending', 'running'].includes((await host.runs.store.getRun(report.runId))?.status ?? '')
  )
    await cancel?.().catch(() => {});
  await browser?.close();
  await host?.close();
  await provider.close();
  await cp(repository, join(evidence, 'files'), { recursive: true });
  await rm(root, { recursive: true, force: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(task, report.passed, report.failure, report.verified, join(evidence, 'report.json'));
}

async function verifyBehavior(
  kind: Task,
  dir: string,
  pkg: { bin?: string | Record<string, string>; scripts?: Record<string, string> },
  entries: string[],
  sourceDigest: string
) {
  const docs = await Promise.all(
    entries.filter((p) => /\.md$/i.test(p)).map((p) => readFile(join(dir, p), 'utf8'))
  );
  const bin = typeof pkg.bin === 'string' ? pkg.bin : Object.values(pkg.bin ?? {})[0];
  const documented = docs.join('\n').match(/\bnode\s+(?:\.\/)?([\w./-]+\.[cm]?js)\b/)?.[1];
  const argv =
    bin || documented
      ? ['node', (bin || documented)!]
      : pkg.scripts?.start
        ? ['npm', '--silent', 'start', '--']
        : null;
  assert(argv, 'no usable CLI entry in package or usage example');
  const driver = `
    const fs=require('node:fs'), {spawnSync}=require('node:child_process');
    const [data, serialized, opts]=process.argv.slice(1);
    const [program,...base]=JSON.parse(serialized);
    const file=require('node:path').join(require('node:os').tmpdir(),'sample.json');
    fs.writeFileSync(file,data);
    const {status,stdout,stderr,error}=spawnSync(program,[...base,file,...JSON.parse(opts)],{encoding:'utf8',timeout:10000});
    if(error || status===null) throw error ?? Error('CLI terminated');
    console.log(JSON.stringify({status,stdout,stderr}));
  `;
  const check = async (data: string, flags: string[], expected?: unknown) => {
    const result = await run(
      dir,
      ['node', '-e', driver, data, JSON.stringify(argv), JSON.stringify(flags)],
      sourceDigest
    );
    assert.equal(result.exitCode, 0, result.stderr.text);
    assert.equal(result.verifiedSourceDigest, sourceDigest);
    const cli = JSON.parse(result.stdout.text);
    if (expected === undefined) {
      assert.notEqual(cli.status, 0);
      assert(cli.stderr.trim());
    } else {
      assert.equal(cli.status, 0, cli.stderr);
      assert.deepEqual(JSON.parse(cli.stdout), expected);
    }
  };
  if (kind === 'create') {
    await check('[{"level":"trace"},{"level":"warn"},{"level":"trace"}]', [], {
      trace: 2,
      warn: 1
    });
    await check('[]', [], {});
    await check('{bad', []);
    await check('{}', []);
  } else {
    const rows = JSON.stringify([
      { path: 'a.txt', bytes: 1 },
      { path: 'z.TXT', bytes: 3 },
      { path: 'd.csv', bytes: 7 },
      { path: 'e.tXt', bytes: 5 }
    ]);
    await check(rows, [], ['a.txt', 'z.TXT', 'd.csv', 'e.tXt']);
    await check(rows, ['--ext', 'txt'], ['a.txt', 'z.TXT', 'e.tXt']);
    if (kind === 'feature') {
      const flag = docs.join('\n').match(/--(?:min|minimum)[\w-]*/)?.[0];
      assert(flag, 'missing documented size option');
      await check(rows, [flag, '3'], ['z.TXT', 'd.csv', 'e.tXt']);
      await check(rows, ['--ext', 'txt', flag, '3'], ['z.TXT', 'e.tXt']);
    }
  }
}
