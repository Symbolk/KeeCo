import { fork, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

/** Keeps socket admission and liveness supervision outside Cordis execution.
 * Sockets are transferred, not HTTP-proxied: peer identity, upgrades and streams
 * retain their original semantics. The child alone owns DB leases and plugins. */
export async function startPluginHost(options: {
  entry: URL;
  args: string[];
  host: string;
  port: number;
  heartbeatMs?: number;
  startupMs?: number;
  heapMb?: number;
  platform?: NodeJS.Platform;
}) {
  let child: ChildProcess | undefined,
    ready = false,
    stopping = false;
  let lastBeat = Date.now(),
    started = Date.now(),
    transfers = 0,
    active = 0;
  let restarts: number[] = [],
    retry: ReturnType<typeof setTimeout> | undefined;
  let serial = 0;
  const server = createServer({ pauseOnConnect: true }, (socket) => {
    if (!ready || !child?.connected || transfers >= 32 || active >= 512) {
      socket.end(
        'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
      );
      return;
    }
    transfers++;
    active++;
    const current = child;
    current.send({ kind: 'connection', serial: ++serial }, socket, (error) => {
      if (current !== child) {
        socket.destroy();
        return;
      }
      transfers--;
      if (error) {
        active = Math.max(0, active - 1);
        socket.destroy();
      }
    });
  });
  const launch = () => {
    if (stopping) return;
    ready = false;
    active = 0;
    transfers = 0;
    started = lastBeat = Date.now();
    child = fork(options.entry, options.args, {
      execArgv: [`--max-old-space-size=${options.heapMb ?? 1024}`],
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      serialization: 'json'
    });
    const current = child;
    current.on('message', (message: unknown) => {
      if (!message || typeof message !== 'object' || current !== child) return;
      const kind = (message as { kind?: unknown }).kind;
      if (kind === 'heartbeat') lastBeat = Date.now();
      if (kind === 'ready') {
        ready = true;
        lastBeat = Date.now();
      }
      if (kind === 'connection-closed') active = Math.max(0, active - 1);
    });
    current.on('error', () => {
      ready = false;
      current.kill('SIGKILL');
    });
    current.once('exit', () => {
      if (current !== child) return;
      ready = false;
      if (stopping) return;
      restarts = restarts.filter((time) => Date.now() - time < 60_000);
      restarts.push(Date.now());
      // A broken config or repeatedly crashing plugin cannot create a fork storm.
      retry = setTimeout(launch, restarts.length > 5 ? 60_000 : 250 * restarts.length);
    });
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  launch();
  const watchdog = setInterval(() => {
    if (!child || stopping) return;
    if (
      (!ready && Date.now() - started > (options.startupMs ?? 90_000)) ||
      (ready && Date.now() - lastBeat > (options.heartbeatMs ?? 5_000))
    ) {
      ready = false;
      child.kill('SIGKILL'); // Wait for exit before any replacement can own work.
    }
  }, 250);
  let closing: Promise<void> | undefined;
  return {
    server,
    get childPid() {
      return child?.pid;
    },
    close(): Promise<void> {
      return (closing ??= (async () => {
        stopping = true;
        ready = false;
        clearInterval(watchdog);
        clearTimeout(retry);
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        const current = child;
        if (current && current.exitCode === null && current.signalCode === null) {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => current.kill('SIGKILL'), 12_000);
            current.once('exit', (code) => {
              clearTimeout(timer);
              if (code === 0) resolve();
              else reject(new Error('plugin_host_shutdown_failed'));
            });
            if ((options.platform ?? process.platform) === 'win32') {
              if (current.connected) current.disconnect();
            } else current.kill('SIGTERM');
          });
        }
        await closed;
      })());
    }
  };
}
