// Private supervisor. Host IPC closure (including a host crash) revokes the
// whole process group. Only the trusted host constructs the Seatbelt arguments.
import { rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';

if (process.send && process.argv[2] === '--project-shell-worker') {
  process.once(
    'message',
    (input: {
      executable: string;
      cleanup: string[];
      args: string[];
      env: NodeJS.ProcessEnv;
      cwd: string;
      timeoutMs: number;
    }) => {
      const child = spawn(input.executable, input.args, {
        cwd: input.cwd,
        env: input.env,
        detached: true,
        stdio: ['ignore', 'inherit', 'inherit']
      });
      let timedOut = false;
      const kill = () => {
        if (!child.pid) return;
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, input.timeoutMs);
      process.on('disconnect', kill);
      process.on('message', kill);
      child.once('error', (error) => process.stderr.write(error.message));
      child.once('exit', kill);
      child.once('close', async (exitCode, signal) => {
        kill();
        clearTimeout(timer);
        await Promise.all(
          input.cleanup.map((directory) => rm(directory, { recursive: true, force: true }))
        );
        if (process.connected)
          process.send!({ exitCode, signal, timedOut }, () => process.disconnect());
      });
    }
  );
}
