import { fork } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DefaultArtifactClient } from '@actions/artifact';
import { ciDirectory, root, writeJson } from '../../../scripts/ci/common.mjs';
import { loadQueuePlan, completedBatches, drainQueue } from '../../../scripts/ci/claim-backend.mjs';
import { suiteEnvironment } from '../../../scripts/ci/test-plan.mjs';

const { plan, planDigest } = loadQueuePlan();
const names = Object.keys(plan.suites).filter((name) => name.startsWith('backend-'));
const attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
const prefix = `ci-claim-${attempt}-${planDigest.slice(0, 16)}-`;
const client = new DefaultArtifactClient();
const marker = join(ciDirectory, 'claim.txt');
writeFileSync(marker, process.env.WORKER_ID + '\n');
const previous = join(ciDirectory, 'previous');
mkdirSync(previous, { recursive: true });
const done = completedBatches(plan, planDigest, previous, attempt);
const env = suiteEnvironment(plan.suites[names[0]]);
// The Vitest process has no use for the action's artifact credentials.
for (const key of [
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN'
])
  delete env[key];
const child = fork(join(root, 'scripts/ci/backend-batch-runner.mjs'), [], { env });
const stopped = once(child, 'exit').then(([code, signal]) => {
  throw Error(`Vitest worker exited: ${code ?? signal}`);
});
async function exchange(command) {
  const response = once(child, 'message');
  if (command !== undefined) child.send(command);
  return (await Promise.race([response, stopped]))[0];
}
try {
  if ((await exchange()) !== 'ready') throw Error('Vitest worker did not initialize');
  const claimed = new Set();
  async function claim(name) {
    if (claimed.has(name)) return false;
    try {
      await client.uploadArtifact(prefix + name, [marker], ciDirectory, {
        retentionDays: 1,
        compressionLevel: 0
      });
      return true;
    } catch (error) {
      if (!/\(409\) Conflict.*already exists/is.test(error.message)) throw error;
      // Listing is only an optimization: CreateArtifact arbitrates every race.
      const { artifacts } = await client.listArtifacts();
      for (const a of artifacts)
        if (a.name.startsWith(prefix)) claimed.add(a.name.slice(prefix.length));
      return false;
    }
  }
  const batches = [];
  const started = Date.now();
  const ok = await drainQueue(names, done, claim, async (name) => {
    batches.push(name);
    console.log(
      `Worker ${process.env.WORKER_ID}: ${name} (${plan.suites[name].files.length} files)`
    );
    return exchange(name);
  });
  const files = batches.reduce((count, name) => count + plan.suites[name].files.length, 0);
  const durationMs = Date.now() - started;
  writeJson(join(ciDirectory, 'reports', 'worker.json'), {
    worker: process.env.WORKER_ID,
    attempt,
    batches,
    files,
    durationMs
  });
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `Claimed ${batches.length} batches, ${files} files in ${(durationMs / 60000).toFixed(1)} minutes.\n`
  );
  if (!ok) process.exitCode = 1;
} finally {
  if (child.connected) child.send(null);
  // Also observe a crash during shutdown.
  await stopped.catch((error) => {
    if (child.exitCode !== 0) throw error;
  });
}
