import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { CodeSandboxPort, CodeCommandResult } from '@keeco/plugins/builtin/project-files';
import {
  cleanupProjectSandboxes,
  createProjectSandbox,
  DEFAULT_PROJECT_IMAGE
} from './project-sandbox.js';
import { buildCommandEnv, OutputCollector, validateCommandArgv } from './project-workspace.js';

const execute = promisify(execFile);
/** Uses the existing container boundary; never runs model commands on the host. */
export function createLocalCodeSandbox(image = DEFAULT_PROJECT_IMAGE): CodeSandboxPort {
  return {
    recover: cleanupProjectSandboxes,
    async run(input) {
      input.signal.throwIfAborted();
      const command = validateCommandArgv(input.command);
      if (!command.ok) throw new Error(command.reason);
      const imageInfo = await execute(
        'docker',
        ['image', 'inspect', image, '--format', '{{.Id}}'],
        { timeout: 10_000, maxBuffer: 4096, signal: input.signal }
      );
      const imageId = imageInfo.stdout.trim();
      if (!/^sha256:[a-f0-9]{64}$/.test(imageId))
        throw new Error('local_runtime_image_unavailable');
      const sandbox = await createProjectSandbox({
        directory: input.directory,
        cwd: input.cwd ? `/workspace/${input.cwd}` : '/workspace',
        argv: command.argv,
        env: buildCommandEnv('/tmp', '/tmp'),
        image: imageId,
        timeoutMs: input.timeoutMs
      });
      const started = Date.now();
      const stdout = new OutputCollector(48_000, 16_000),
        stderr = new OutputCollector(48_000, 16_000);
      try {
        input.signal.throwIfAborted();
        return await new Promise<CodeCommandResult>((resolve) => {
          const child = spawn(sandbox.argv[0]!, sandbox.argv.slice(1), {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
          });
          let canceled = false,
            timedOut = false,
            settled = false;
          const stop = () => {
            void sandbox
              .dispose()
              .catch(() => {})
              .finally(() => child.kill('SIGKILL'));
          };
          const abort = () => {
            canceled = true;
            stop();
          };
          const timer = setTimeout(() => {
            timedOut = true;
            stop();
          }, input.timeoutMs);
          const finish = (exitCode: number | null, signal: string | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            input.signal.removeEventListener('abort', abort);
            resolve({
              exitCode: canceled || timedOut ? null : exitCode,
              signal,
              canceled,
              timedOut,
              durationMs: Date.now() - started,
              image: imageId,
              stdout: stdout.finish(),
              stderr: stderr.finish()
            });
          };
          child.stdout.on('data', (data: Buffer) => stdout.push(data));
          child.stderr.on('data', (data: Buffer) => stderr.push(data));
          child.on('error', (error) => {
            stderr.push(Buffer.from(error.message));
            finish(null, null);
          });
          child.on('close', finish);
          input.signal.addEventListener('abort', abort, { once: true });
          if (input.signal.aborted) abort();
        });
      } finally {
        // No snapshot cleanup or next command until the container is gone.
        await sandbox.dispose();
      }
    }
  };
}
