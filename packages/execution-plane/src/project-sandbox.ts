import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { newEntityId } from '@keeco/ids';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const exec = promisify(execFile);
export const DEFAULT_PROJECT_IMAGE = 'keeco-project-runtime:local';
export class ProjectSandboxError extends Error {
  constructor(cause: unknown) {
    super(
      'project_sandbox_unavailable: 请检查 Docker、项目运行时镜像和工作区目录共享；未执行宿主机命令。',
      { cause }
    );
  }
}
export const projectWorkspaceLabel = (directory: string) =>
  `keeco.project.workspace=${createHash('sha256').update(directory).digest('hex')}`;

/** Caller holds the project advisory lock. Recover containers left by a crashed owner. */
export async function cleanupProjectSandboxes(directory: string): Promise<void> {
  try {
    const { stdout } = await exec(
      'docker',
      ['ps', '-aq', '--filter', `label=${projectWorkspaceLabel(directory)}`],
      { timeout: 15_000 }
    );
    const ids = stdout.trim().split(/\s+/u).filter(Boolean);
    if (ids.length) await exec('docker', ['rm', '-f', ...ids], { timeout: 30_000 });
  } catch (error) {
    throw new ProjectSandboxError(error);
  }
}

/** Only the project tree is mounted. There is deliberately no host-process fallback. */
export async function createProjectSandbox(input: {
  directory: string;
  cwd: string;
  argv: string[];
  env: NodeJS.ProcessEnv;
  image: string;
  timeoutMs: number;
}): Promise<{ argv: string[]; dispose(): Promise<void> }> {
  const name = newEntityId();
  const verification = await mkdtemp(path.join(tmpdir(), 'keeco-mount-'));
  const marker = `.keeco-mount-${randomBytes(16).toString('hex')}`;
  const token = randomBytes(32).toString('hex');
  await writeFile(path.join(input.directory, marker), token, { flag: 'wx', mode: 0o644 });
  // create before start: cancellation can always remove a known container,
  // including when its command daemonizes or ignores termination signals.
  const args = [
    'create',
    '--name',
    name,
    '--label',
    projectWorkspaceLabel(input.directory),
    '--pull',
    'never',
    '--init',
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '256',
    '--memory',
    '1g',
    '--memory-swap',
    '1g',
    '--cpus',
    '2',
    '--user',
    `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
    '--tmpfs',
    '/tmp:rw,nosuid,nodev,size=256m,mode=1777',
    '--mount',
    `type=bind,source=${input.directory},target=/workspace`,
    '--workdir',
    input.cwd,
    '--entrypoint',
    '/usr/bin/timeout'
  ];
  for (const [key, value] of Object.entries(input.env)) {
    if (value !== undefined) args.push('--env', `${key}=${value}`);
  }
  // The container enforces its lifetime even if the API process disappears.
  args.push(input.image, '--signal=KILL', `${Math.ceil(input.timeoutMs / 1000)}s`, ...input.argv);
  try {
    await exec('docker', args, { timeout: 30_000, maxBuffer: 65_536 });
    // A remote daemon may see a different directory with the same path.
    await exec(
      'docker',
      ['cp', `${name}:/workspace/${marker}`, path.join(verification, 'marker')],
      { timeout: 15_000 }
    );
    if ((await readFile(path.join(verification, 'marker'), 'utf8')) !== token)
      throw new Error('project_workspace_mount_mismatch');
  } catch (error) {
    await exec('docker', ['rm', '-f', name], { timeout: 15_000 }).catch(() => undefined);
    throw new ProjectSandboxError(error);
  } finally {
    await rm(path.join(input.directory, marker), { force: true });
    await rm(verification, { recursive: true, force: true });
  }
  let removal: Promise<void> | undefined;
  return {
    argv: ['docker', 'start', '--attach', name],
    dispose() {
      // Await removal before allowing sync-back or the next project command.
      return (removal ??= exec('docker', ['rm', '-f', name], {
        timeout: 30_000,
        maxBuffer: 65_536
      }).then(() => undefined));
    }
  };
}
