import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  macosSystemReadRoots,
  mergeDenyRead,
  seatbeltAvailable,
  writeStdioSeatbelt
} from './sandbox-policy.js';

interface IsolatedNodeCommand {
  directory: string;
  args: string[];
  inputDirectory: string;
  stateDirectory?: string;
  loopbackPort?: number;
  signal?: AbortSignal;
}

const execute = promisify(execFile);
const commandOptions = {
  timeout: 60_000,
  killSignal: 'SIGKILL',
  maxBuffer: 8 * 1024 * 1024,
  encoding: 'utf8'
} as const;

// Use the repository's existing Node 24 project image with the local daemon only.
async function runOfflineContainer(options: IsolatedNodeCommand) {
  if (options.loopbackPort !== undefined)
    throw new Error('此宿主的隔离环境仅支持离线执行。连接织语浏览器需要 macOS Seatbelt。');
  const host =
    process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
  const name = 'keeco-weave-' + randomUUID();
  const mounts = [
    { source: options.directory, target: '/task', readonly: true },
    { source: options.inputDirectory, target: '/input', readonly: true },
    ...(options.stateDirectory
      ? [{ source: options.stateDirectory, target: '/state', readonly: false }]
      : [])
  ];
  const args = options.args.map((arg) => {
    if (!isAbsolute(arg)) return arg;
    for (const { source, target } of mounts) {
      const rel = relative(source, arg);
      if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
        return posix.join(target, ...rel.split(sep));
    }
    throw new Error('生成代码参数超出隔离目录。');
  });
  const mountArgs = mounts.flatMap(({ source, target, readonly }) => [
    '--mount',
    'type=bind,"source=' +
      source.replaceAll('"', '""') +
      '",target=' +
      target +
      (readonly ? ',readonly' : '')
  ]);
  try {
    await execute(
      'docker',
      [
        '--host',
        host,
        'create',
        '--name',
        name,
        '--rm',
        '--pull=never',
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--pids-limit=64',
        '--memory=256m',
        '--cpus=1',
        '--user',
        `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,size=64m,mode=1777',
        '--env',
        'HOME=/tmp',
        ...mountArgs,
        '--workdir',
        '/task',
        '--entrypoint',
        '/usr/bin/timeout',
        'keeco-project-runtime:local',
        '--signal=KILL',
        '60s',
        'node',
        ...args
      ],
      { timeout: 15_000, signal: options.signal }
    ).catch((error: unknown) => {
      if (options.signal?.aborted) throw error;
      throw new Error(
        '织语离线执行需要本机 Docker 和 keeco-project-runtime:local 镜像。' +
          (error instanceof Error ? ' ' + error.message : ''),
        { cause: error }
      );
    });
    return await execute('docker', ['--host', host, 'start', '--attach', name], {
      ...commandOptions,
      signal: options.signal
    });
  } finally {
    await execute('docker', ['--host', host, 'rm', '-f', name], { timeout: 15_000 }).catch(
      () => {}
    );
  }
}

/** Run a generated Node entry with a read-only source directory and host-selected I/O. */
export async function runIsolatedNodeCommand(options: IsolatedNodeCommand) {
  options.signal?.throwIfAborted();
  if (!seatbeltAvailable()) return runOfflineContainer(options);
  const directory = await realpath(options.directory);
  const inputs = await realpath(options.inputDirectory);
  const state = options.stateDirectory ? [await realpath(options.stateDirectory)] : [];
  const node = await realpath(process.execPath);
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'keeco-node-')));
  try {
    const profile = writeStdioSeatbelt(scratch, {
      agentBin: node,
      protectedProjectRoot: directory,
      readRoots: [...macosSystemReadRoots(), node, directory, inputs, scratch, ...state],
      writeRoots: [scratch, ...state],
      denyRead: mergeDenyRead(),
      loopbackOutboundPorts: options.loopbackPort === undefined ? [] : [options.loopbackPort]
    });
    const [command, ...prefix] = profile.argvPrefix;
    return await execute(command!, [...prefix, node, ...options.args], {
      cwd: directory,
      env: { HOME: scratch, TMPDIR: scratch, LANG: 'en_US.UTF-8' },
      signal: options.signal,
      ...commandOptions
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
