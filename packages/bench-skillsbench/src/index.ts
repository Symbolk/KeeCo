import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir, platform, arch } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import type { Plugin } from '@keeco/cordis';
import {
  EvaluationError,
  evaluationDigest as digest,
  type BenchmarkContribution,
  type EvaluationArtifact
} from '@keeco/evaluation';
import { skillsBenchConfigSchema, type SkillsBenchConfig } from './config.js';
export { skillsBenchConfigSchema, type SkillsBenchConfig } from './config.js';
const exec = promisify(execFile);
const bridge = fileURLToPath(new URL('../bridge/task_runtime.py', import.meta.url));
async function files(root: string, prefix = ''): Promise<EvaluationArtifact[]> {
  const result: EvaluationArtifact[] = [];
  for (const name of (await readdir(join(root, prefix))).sort()) {
    if (name === '__pycache__' || name === '.git' || name === 'docker-config') continue;
    const path = join(prefix, name),
      stat = await lstat(join(root, path));
    if (stat.isSymbolicLink()) throw new EvaluationError('skillsbench_symlink_unsupported');
    if (stat.isDirectory()) result.push(...(await files(root, path)));
    else if (stat.isFile())
      result.push({
        path,
        bytes: stat.size,
        digest: `sha256:${createHash('sha256')
          .update(await readFile(join(root, path)))
          .digest('hex')}`
      });
  }
  return result;
}
async function cleanSource(directory: string, commit: string) {
  const head = await exec('git', ['-C', directory, 'rev-parse', 'HEAD']);
  const status = await exec('git', [
    '-C',
    directory,
    'status',
    '--porcelain',
    '--untracked-files=normal'
  ]);
  if (head.stdout.trim() !== commit || status.stdout.trim())
    throw new EvaluationError('skillsbench_source_changed');
}
export function skillsBenchContribution(raw: SkillsBenchConfig): BenchmarkContribution {
  const config = skillsBenchConfigSchema.parse(raw);
  return {
    key: 'skillsbench',
    pin: {
      plugin: '@keeco/bench-skillsbench',
      version: '0.1.0',
      digest: digest({
        adapter: digest([
          readFileSync(fileURLToPath(import.meta.url), 'utf8'),
          readFileSync(bridge, 'utf8')
        ]),
        source: config.sourceCommit,
        benchflow: config.benchflowCommit
      }),
      configDigest: digest(config)
    },
    descriptor: {
      name: 'SkillsBench',
      kinds: ['skill'],
      metric: 'reward',
      source: 'https://github.com/benchflow-ai/skillsbench'
    },
    async resolve() {
      await cleanSource(config.sourceDirectory, config.sourceCommit);
      const plans = [];
      for (const profile of config.profiles) {
        const tasks = [];
        for (const purpose of ['development', 'final'] as const)
          for (const key of profile[purpose]) {
            const all = await files(join(config.sourceDirectory, 'tasks', key));
            if (
              !all.some((f) => f.path === 'task.md') ||
              !all.some((f) => f.path === 'verifier/test.sh') ||
              !all.some((f) => f.path === 'environment/Dockerfile')
            )
              throw new EvaluationError('skillsbench_task_unsupported');
            tasks.push({
              key,
              purpose,
              digest: digest(all),
              environmentDigest: digest(all.filter((f) => f.path.startsWith('environment/'))),
              verifierDigest: digest(all.filter((f) => f.path.startsWith('verifier/')))
            });
          }
        plans.push({
          name: profile.name,
          tasks,
          repeats: profile.repeats,
          minimumScore: profile.minimumScore,
          budget: profile.budget,
          limitations: [
            'Public upstream tasks; no contamination-free holdout claim.',
            'Instruction-only Skill candidates; terminal runtime, no external plugin dependencies.',
            'Task Dockerfiles may use mutable base images and package indexes; recorded source pins do not imply hermetic builds.'
          ]
        });
      }
      return plans;
    },
    async preflight(plan) {
      await cleanSource(config.sourceDirectory, config.sourceCommit);
      await cleanSource(config.benchflowDirectory, config.benchflowCommit);
      await exec('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 10000 });
      for (const task of plan.tasks)
        if (digest(await files(join(config.sourceDirectory, 'tasks', task.key))) !== task.digest)
          throw new EvaluationError('skillsbench_task_changed');
    },
    async executeTrial(input) {
      await input.authorize();
      await input.onPhase?.('preparing');
      if (!/^[a-f0-9-]{36}$/.test(input.executionId))
        throw new EvaluationError('skillsbench_execution_id_invalid');
      const root = join(config.evidenceDirectory, input.executionId);
      await mkdir(root, { recursive: true, mode: 0o700 });
      const skillsDir = join(root, 'skills');
      await mkdir(join(skillsDir, 'candidate'), { recursive: true, mode: 0o700 });
      await writeFile(
        join(skillsDir, 'candidate', 'SKILL.md'),
        `---\nname: candidate\ndescription: Frozen KeeCo candidate skill\n---\n\n${input.candidate.instruction}`,
        { mode: 0o600 }
      );
      const imageLocks = join(config.evidenceDirectory, 'image-locks');
      await mkdir(imageLocks, { recursive: true, mode: 0o700 });
      const imageLock = join(
        imageLocks,
        digest({
          directory: config.evidenceDirectory,
          task: input.task.digest,
          benchflow: config.benchflowCommit,
          platform: platform(),
          arch: arch()
        }).slice(7) + '.json'
      );
      let pinnedImage: string | undefined;
      try {
        pinnedImage = JSON.parse(await readFile(imageLock, 'utf8')).imageId as string;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (pinnedImage) {
        if (!/^sha256:[a-f0-9]{64}$/.test(pinnedImage))
          throw new EvaluationError('skillsbench_image_lock_invalid');
        if (
          (
            await exec('docker', ['image', 'inspect', '--format', '{{.Id}}', pinnedImage])
          ).stdout.trim() !== pinnedImage
        )
          throw new EvaluationError('skillsbench_image_unavailable');
      }
      const retainedTag = 'keeco-skillsbench-cache:' + digest(imageLock).slice(7);
      const trialTag = 'keeco-skillsbench-trial:' + input.executionId;
      if (pinnedImage) await exec('docker', ['image', 'tag', pinnedImage, trialTag]);
      const configuration = join(root, 'request.json');
      await writeFile(
        configuration,
        JSON.stringify({
          taskPath: join(config.sourceDirectory, 'tasks', input.task.key),
          executionId: input.executionId,
          jobsDir: join(root, 'jobs'),
          skillsDir,
          skillMode: input.candidate.mode ?? 'with-skill',
          ...(pinnedImage ? { imageRef: trialTag } : {})
        }),
        { mode: 0o600 }
      );
      const dockerConfig = join(root, 'docker-config');
      await mkdir(dockerConfig, { recursive: true, mode: 0o700 });
      await writeFile(
        join(dockerConfig, 'config.json'),
        JSON.stringify({
          cliPluginsExtraDirs: [
            '/opt/homebrew/lib/docker/cli-plugins',
            join(homedir(), '.docker', 'cli-plugins')
          ]
        }),
        { mode: 0o600 }
      );
      const dockerHost = (
        await exec('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
      ).stdout.trim();
      const child = spawn(config.python, [bridge, configuration], {
        cwd: root,
        stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
        env: {
          PATH: `${dirname(config.python)}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
          HOME: homedir(),
          DOCKER_CONFIG: dockerConfig,
          DOCKER_HOST: dockerHost,
          TMPDIR: root,
          PYTHONPATH: join(config.benchflowDirectory, 'src'),
          BENCHFLOW_AGENTS_SOURCE: 'off',
          PYTHONUNBUFFERED: '1'
        }
      });
      const exit = new Promise<void>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) =>
          code === 0 ? resolve() : reject(new EvaluationError('skillsbench_bridge_failed'))
        );
      });
      // Observe immediately, including spawn failure before the first control message.
      void exit.catch(() => {});
      const log = createWriteStream(join(root, 'runtime.log'), { mode: 0o600 });
      child.stdout!.pipe(log, { end: false });
      child.stderr!.pipe(log, { end: false });
      const channel = child.stdio[3];
      if (!channel || !('read' in channel))
        throw new EvaluationError('skillsbench_channel_missing');
      const lines = createInterface({ input: channel })[Symbol.asyncIterator]();
      const next = async (): Promise<Record<string, unknown>> => {
        const row = await Promise.race([
          lines.next(),
          exit.then(() => {
            throw new EvaluationError('skillsbench_bridge_closed');
          })
        ]);
        if (row.done) {
          await exit;
          throw new EvaluationError('skillsbench_bridge_closed');
        }
        if (row.value.length > 2_000_000)
          throw new EvaluationError('skillsbench_bridge_output_invalid');
        return JSON.parse(row.value) as Record<string, unknown>;
      };
      const abort = () => {
        child.kill('SIGTERM');
      };
      let kill: NodeJS.Timeout | undefined;
      const hardStop = () => {
        abort();
        child.stdin!.end();
        if (kill) return;
        kill = setTimeout(() => child.kill('SIGKILL'), 15000);
        kill.unref();
      };
      input.signal.addEventListener('abort', hardStop, { once: true });
      const trajectory: unknown[] = [];
      try {
        input.signal.throwIfAborted();
        const ready = await next();
        if (ready['ready'] !== true || typeof ready['prompt'] !== 'string')
          throw new EvaluationError('skillsbench_bridge_not_ready');
        const containers = (
          await exec('docker', [
            'ps',
            '-q',
            '--filter',
            'label=com.docker.compose.project=' + input.executionId
          ])
        ).stdout
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        if (containers.length !== 1)
          throw new EvaluationError('skillsbench_container_binding_invalid');
        const imageId = (
          await exec('docker', ['inspect', '--format', '{{.Image}}', containers[0]!])
        ).stdout.trim();
        if (pinnedImage && imageId !== pinnedImage)
          throw new EvaluationError('skillsbench_image_changed');
        if (!pinnedImage) {
          await exec('docker', ['image', 'tag', imageId, retainedTag]);
          try {
            await writeFile(imageLock, JSON.stringify({ imageId, tag: retainedTag }), {
              flag: 'wx',
              mode: 0o600
            });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            if (JSON.parse(await readFile(imageLock, 'utf8')).imageId !== imageId)
              throw new EvaluationError('skillsbench_image_lock_conflict');
          }
        }
        await input.onPhase?.('executing');
        const execution = await input.runCandidate({
          candidate: input.candidate,
          prompt: ready['prompt'],
          workspace: ready['workspace'],
          signal: input.signal,
          maxCalls: input.maxCalls,
          call: input.call,
          authorize: input.authorize,
          onTrace: (record) => trajectory.push(record),
          execute: async (command) => {
            child.stdin!.write(JSON.stringify({ action: 'bash', command }) + '\n');
            return next();
          }
        });
        await input.authorize();
        await input.onPhase?.('verifying');
        child.stdin!.write(JSON.stringify({ action: 'verify' }) + '\n');
        const result = await next();
        child.stdin!.end();
        await exit;
        if (result['error'] || result['verifierError'] || typeof result['reward'] !== 'number')
          throw new EvaluationError('skillsbench_verifier_failed');
        await writeFile(join(root, 'native-result.json'), JSON.stringify(result), { mode: 0o600 });
        await writeFile(join(root, 'keeco-trajectory.json'), JSON.stringify(trajectory), {
          mode: 0o600
        });
        log.end();
        await once(log, 'finish');
        const artifacts = (await files(root)).map((file) => ({
          ...file,
          path: input.executionId + '/' + file.path
        }));
        const diagnostics: string[] = [];
        if (input.task.purpose === 'development') {
          for (const file of artifacts.filter((f) => f.path.endsWith('/verifier/ctrf.json'))) {
            const report = JSON.parse(
              await readFile(join(config.evidenceDirectory, file.path), 'utf8')
            ) as { results?: { tests?: { name?: string; status?: string }[] } };
            for (const test of report.results?.tests ?? [])
              if (test.status === 'failed' && typeof test.name === 'string')
                diagnostics.push(test.name.slice(0, 200));
          }
        }
        return {
          diagnostics: diagnostics.slice(0, 20),
          reward: result['reward'],
          passed: result['reward'] === 1,
          ...execution,
          environment: {
            imageId,
            benchflowCommit: config.benchflowCommit,
            sourceCommit: config.sourceCommit,
            platform: platform(),
            arch: arch()
          },
          artifacts
        };
      } finally {
        await writeFile(join(root, 'keeco-trajectory.json'), JSON.stringify(trajectory), {
          mode: 0o600
        });
        if (child.exitCode === null) {
          hardStop();
          child.stdin!.end();
          await exit.catch(() => {});
        }
        if (kill) clearTimeout(kill);
        input.signal.removeEventListener('abort', hardStop);
        await lines.return?.();
        if (!log.writableFinished) {
          log.end();
          await once(log, 'finish');
        }
      }
    }
  };
}
export function createSkillsBenchPlugin(contribution: BenchmarkContribution): Plugin.Object {
  return {
    name: 'keeco-bench-skillsbench',
    inject: ['benchmarkRegistry'],
    apply(ctx) {
      ctx.effect(
        () => ctx.benchmarkRegistry.registry.register(contribution),
        'skillsbench-contribution'
      );
    }
  };
}
