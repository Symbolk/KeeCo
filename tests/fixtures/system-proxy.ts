import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HostKeyProvider,
  SocketHostControlTransport
} from '../../apps/api/src/host-key-provider.js';

/** An isolated Electron host with real OS routing and the production authenticated socket. */
export async function startSystemProxyHost() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-system-proxy-live-'));
  const binary = createRequire(import.meta.url)('electron') as string;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(
    binary,
    [fileURLToPath(new URL('./system-proxy-host.mjs', import.meta.url)), root],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()));
  let diagnostic = '';
  child.stderr.on('data', (chunk: Buffer) => {
    diagnostic = (diagnostic + chunk.toString()).slice(-4096);
  });
  const transport = new SocketHostControlTransport({
    socketPath: join(root, 'host.sock'),
    handshakePath: join(root, 'nonce')
  });
  const provider = new HostKeyProvider({ transport });
  const close = async () => {
    await provider.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      await exited;
    } finally {
      clearTimeout(force);
      await rm(root, { recursive: true, force: true });
    }
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => finish(Error(`system_proxy_test_host_timeout: ${diagnostic}`)),
        15000
      );
      let output = '';
      const data = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-1024);
        if (output.includes('KEECO_PROXY_READY\n')) finish();
      };
      const failed = () => finish(Error('system_proxy_test_host_failed'));
      const finish = (error?: Error) => {
        clearTimeout(timeout);
        child.stdout.off('data', data);
        child.off('error', failed);
        child.off('exit', failed);
        if (error) reject(error);
        else resolve();
      };
      child.stdout.on('data', data);
      child.once('error', failed);
      child.once('exit', failed);
    });
    return { provider, close };
  } catch (error) {
    await close();
    throw error;
  }
}
