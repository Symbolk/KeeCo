// Upstream oracle/empty-output calibration, NOT KeeCo model capability scores.
// Containers and temporary evidence are isolated; only a compact audit report survives.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdtemp, rm, mkdir, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { parse } from 'yaml';
import { runSkillBenchmark } from '@keeco/evaluation';
import { newEntityId } from '@keeco/ids';
import { skillsBenchConfigSchema, skillsBenchContribution } from '@keeco/bench-skillsbench';
const configFile = process.argv[2];
if (!configFile)
  throw Error('Usage: node scripts/acceptance/skillsbench-calibration.mjs CONFIG.yaml');
const raw = parse(await readFile(configFile, 'utf8'));
const config = skillsBenchConfigSchema.parse(raw.evaluation?.skillsbench ?? raw);
await mkdir(config.evidenceDirectory, { recursive: true });
const directory = await mkdtemp(join(config.evidenceDirectory, 'calibration-'));
const contribution = skillsBenchContribution({ ...config, evidenceDirectory: directory });
const plans = await contribution.resolve();
const task = plans[0]?.tasks[0];
if (!task) throw Error('A configured task is required');
const oracle = await readFile(
  join(config.sourceDirectory, 'tasks', task.key, 'oracle', 'solve.sh'),
  'utf8'
);
const result = {
  schema: 'keeco.skillsbench-calibration/v1',
  resultClass: 'upstream-calibration-not-model-score',
  task: task.key,
  sourceCommit: config.sourceCommit,
  benchflowCommit: config.benchflowCommit,
  trials: []
};
try {
  await contribution.preflight(plans[0]);
  for (const arm of ['empty', 'upstream-oracle']) {
    let step = 0;
    const phases = [];
    const evidence = await contribution.executeTrial({
      onPhase: async (phase) => {
        phases.push(phase);
      },
      runCandidate: runSkillBenchmark,
      executionId: newEntityId(),
      task,
      candidate: { digest: arm, snapshotDigest: arm, instruction: '', mode: 'no-skill' },
      signal: AbortSignal.timeout(config.profiles[0].budget.maxWallTimeMs),
      maxCalls: 2,
      authorize: async () => {},
      call: async () => ({
        content: JSON.stringify(
          arm === 'upstream-oracle' && step++ === 0 ? { command: oracle } : { done: true }
        ),
        totalTokens: 0,
        modelFingerprint: 'calibration:no-model'
      })
    });
    if (evidence.reward !== (arm === 'empty' ? 0 : 1))
      throw Error('Unexpected calibration reward: ' + arm);
    if (result.trials[0] && result.trials[0].environment.imageId !== evidence.environment.imageId)
      throw Error('Calibration image drift');
    if (phases.join(',') !== 'preparing,executing,verifying')
      throw Error('Missing native progress phases');
    result.trials.push({
      arm,
      phases,
      reward: evidence.reward,
      environment: evidence.environment,
      artifacts: evidence.artifacts,
      artifactsRetained: false
    });
    console.log(JSON.stringify({ arm, reward: evidence.reward }));
  }
  await writeFile(
    resolve('.local/skillsbench-calibration-result.json'),
    JSON.stringify(result, null, 2),
    { mode: 0o600 }
  );
} catch (error) {
  const logs = [];
  for (const file of await readdir(directory, { recursive: true })) {
    if (file.endsWith('runtime.log'))
      logs.push((await readFile(join(directory, file), 'utf8')).slice(-20000));
  }
  await writeFile(resolve('.local/skillsbench-calibration-failure.log'), logs.join('\n'), {
    mode: 0o600
  });
  throw error;
} finally {
  for (const file of await readdir(join(directory, 'image-locks')).catch(() => [])) {
    const lock = JSON.parse(await readFile(join(directory, 'image-locks', file), 'utf8'));
    if (/^keeco-skillsbench-cache:[a-f0-9]{64}$/.test(lock.tag))
      await promisify(execFile)('docker', ['image', 'rm', lock.tag]);
  }
  await rm(directory, { recursive: true, force: true });
}
