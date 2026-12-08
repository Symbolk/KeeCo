import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { backendBatches } from './backend-queue.mjs';
import { openBatchRunner } from './backend-batch-runner.mjs';
import { completedBatches, drainQueue } from './claim-backend.mjs';
import { readJson, root } from './common.mjs';
import { validateResult } from './run-tests.mjs';

test('guided batches preserve both projects, shrink to one and have no fixed worker', async () => {
  const groups = Object.fromEntries(
    ['unit', 'serial'].map((p, i) => [
      'backend-' + p,
      Array.from({ length: i ? 408 : 1590 }, (_, n) => `tests/${p}-${n}.test.ts`)
    ])
  );
  const batches = backendBatches(groups, 8);
  for (const project of ['unit', 'serial']) {
    const group = batches.filter((b) => b.project === project);
    let remaining = groups['backend-' + project].length;
    for (const { files } of group) {
      assert.equal(files.length, Math.min(50, Math.ceil(remaining / 16)));
      remaining -= files.length;
    }
    assert.deepEqual(group.flatMap((b) => b.files).sort(), groups['backend-' + project].sort());
  }
  const names = batches.map((b) => b.name);
  const claimed = new Set(),
    finished = new Set();
  async function claim(n) {
    if (claimed.has(n)) return false;
    claimed.add(n);
    return true;
  }
  await assert.rejects(
    drainQueue(names, finished, claim, async () => {
      throw Error('worker lost');
    }),
    /worker lost/
  );
  await Promise.all(
    Array.from({ length: 8 }, () =>
      drainQueue(names, finished, claim, async (n) => {
        assert(!finished.has(n));
        finished.add(n);
        return true;
      })
    )
  );
  assert.equal(finished.size, names.length - 1);
  const recovered = [];
  assert(
    await drainQueue(
      names,
      finished,
      async () => true,
      async (n) => {
        recovered.push(n);
        return true;
      }
    )
  );
  assert.deepEqual(recovered, [names[0]]);
});

test('warm Vitest returns only the claimed batch and partial reruns preserve only validated receipts', async (t) => {
  const originalExitCode = process.exitCode;
  // The deliberately failing inner Vitest case also sets its host process exit code.
  t.after(() => {
    process.exitCode = originalExitCode;
  });
  const dir = mkdtempSync(join(tmpdir(), 'keeco-queue-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  writeFileSync(join(dir, 'vitest.config.mjs'), "export default {test:{name:'unit'}}");
  const plan = { sha: 'abc', runId: 'queue-test', suites: {} };
  const files = ['green', 'red', 'skipped'];
  for (const [i, f] of files.entries()) {
    writeFileSync(
      join(dir, f + '.test.js'),
      `import {it,expect} from 'vitest'; it${i === 2 ? '.skip' : ''}('case',()=>expect(true).toBe(${i !== 1}));`
    );
    plan.suites['backend-unit-batch-' + (i + 1)] = {
      group: 'backend-unit',
      files: [f + '.test.js']
    };
  }
  const previous = join(dir, 'reports');
  mkdirSync(previous);
  const runner = await openBatchRunner(plan, 'digest', previous, dir);
  try {
    for (const [i, name] of Object.keys(plan.suites).entries()) {
      assert.equal(await runner.run(name), i !== 1);
      const r = readJson(join(previous, name, 'report.json'));
      assert.deepEqual(
        r.result.files.map((f) => f.path),
        plan.suites[name].files
      );
      assert.equal(r.result.skipped, i === 2 ? 1 : 0);
      if (i !== 1) validateResult(r, plan.suites[name]);
    }
  } finally {
    await runner.close();
  }
  assert.deepEqual(
    [
      ...completedBatches(plan, 'digest', previous, Number(process.env.GITHUB_RUN_ATTEMPT || 1) + 1)
    ].sort(),
    ['backend-unit-batch-1', 'backend-unit-batch-3']
  );
});

test('plugin-only preparation generates an empty executable plan', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'keeco-queue-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { createPlan } = await import('./test-plan.mjs');
  const plan = createPlan(root, dir, false, 'plugins');
  assert.deepEqual(plan.suites, {});
  assert.deepEqual(plan.groups, {});
});
