import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SharedSessionPreviewHub } from '../apps/api/src/shared-session-preview.js';
import { newEntityId } from '@keeco/ids';
import type { SessionPreviewFrame } from '@keeco/contracts';
import {
  RedisError,
  RedisNamespace,
  connectRedis,
  createRateLimiter,
  type RedisConnection
} from '@keeco/redis';

/**
 * P08 Redis infrastructure integration tests. A real `redis-server` binary is
 * spawned on a loopback port per suite (no persistence, no docker); machines
 * without the binary skip the suite, which is reported as "not tested" — the
 * same honesty rule as the Seatbelt-gated isolation tests.
 *
 * The server runs with `--requirepass` so the authentication paths are real.
 * The package under test never issues KEYS/FLUSHDB; namespace containment is
 * verified here with a test-side SCAN.
 */

const REDIS_PASSWORD = 'p08-test-password';
const hasRedisServer = spawnSync('redis-server', ['--version'], { stdio: 'ignore' }).status === 0;
const describeRedis = hasRedisServer ? describe : describe.skip;

describeRedis('session previews across API instances', () => {
  it('shares live frames across host aliases without loops, isolates schemas, and closes cleanly', async () => {
    const port = await freePort();
    const server = await startRedis(port);
    cleanup.push(() => stopRedis(server));
    const a = await connect(port);
    const b = await connect(port);
    const local = new SharedSessionPreviewHub();
    const remote = new SharedSessionPreviewHub();
    const isolated = new SharedSessionPreviewHub();
    const errors: string[] = [];
    for (const [hub, connection, host, schema] of [
      [local, a, 'private-host', 'shared'],
      [remote, b, 'docker-host', 'shared'],
      [isolated, b, 'docker-host', 'other']
    ] as const) {
      const relay = await hub.connect(
        connection,
        {
          connectionString: `postgres://user:password@${host}/same_database`,
          schema
        },
        () => errors.push('relay error')
      );
      cleanup.push(() => relay.close());
    }
    const frame: SessionPreviewFrame = {
      sessionId: newEntityId(),
      runId: newEntityId(),
      itemId: 'reply',
      attemptId: 'attempt',
      streamEpoch: 'epoch',
      chunkIndex: 0,
      delta: 'shared'
    };
    const receivedLocal: SessionPreviewFrame[] = [];
    const receivedRemote: SessionPreviewFrame[] = [];
    const receivedIsolated: SessionPreviewFrame[] = [];
    local.subscribe(frame.sessionId, (value) => receivedLocal.push(value));
    remote.subscribe(frame.sessionId, (value) => receivedRemote.push(value));
    isolated.subscribe(frame.sessionId, (value) => receivedIsolated.push(value));
    local.publish(frame);
    await pollUntil(() => receivedRemote.length === 1, 3000, 'remote preview');
    remote.publish({ ...frame, chunkIndex: 1, delta: 'reply' });
    await pollUntil(() => receivedLocal.length === 2, 3000, 'local preview');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(receivedLocal).toEqual(receivedRemote);
    expect(receivedLocal).toHaveLength(2);
    expect(receivedIsolated).toEqual([]);
    expect(errors).toEqual([]);
  });
});

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('no port')));
        return;
      }
      server.close(() => resolvePort(address.port));
    });
  });
}

async function startRedis(port: number): Promise<ChildProcess> {
  const child = spawn(
    'redis-server',
    [
      '--port',
      String(port),
      '--bind',
      '127.0.0.1',
      '--save',
      '',
      '--appendonly',
      'no',
      '--requirepass',
      REDIS_PASSWORD
    ],
    { stdio: 'ignore' }
  );
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (child.exitCode !== null)
      throw new Error(`redis-server exited early with code ${child.exitCode}`);
    try {
      const connection = await connectRedis({
        address: `127.0.0.1:${port}`,
        password: REDIS_PASSWORD,
        connectTimeoutMs: 300
      });
      await connection.close();
      return child;
    } catch {
      if (Date.now() > deadline) throw new Error('redis-server did not become ready');
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
  }
}

function stopRedis(child: ChildProcess): Promise<void> {
  return new Promise((resolveStop) => {
    if (child.exitCode !== null) return resolveStop();
    child.once('exit', () => resolveStop());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3_000).unref();
  });
}

async function connect(port: number): Promise<RedisConnection> {
  const connection = await connectRedis({
    address: `127.0.0.1:${port}`,
    password: REDIS_PASSWORD,
    connectTimeoutMs: 1_000
  });
  cleanup.push(() => connection.close());
  return connection;
}

async function pollUntil(
  predicate: () => boolean,
  timeoutMs: number,
  label: string
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
}

describe('redis namespace and error surface (no server needed)', () => {
  it('builds tenant-scoped keys and rejects escapes', () => {
    const namespace = new RedisNamespace('keeco');
    expect(namespace.key('t1', 'ratelimit', 'login')).toBe('keeco:t1:ratelimit:login');
    expect(() => namespace.key('t1', 'a:b')).toThrow(RedisError);
    expect(() => namespace.key('t 1', 'x')).toThrow(RedisError);
    expect(() => namespace.key('', 'x')).toThrow(RedisError);
    expect(() => namespace.key('glob*', 'x')).toThrow(RedisError);
    expect(() => new RedisNamespace('BAD PREFIX')).toThrow(RedisError);
  });

  it('rejects malformed addresses without leaking configuration', async () => {
    await expect(connectRedis({ address: 'no-port', connectTimeoutMs: 200 })).rejects.toThrow(
      /host:port/
    );
  });
});

describeRedis('redis infrastructure (spawned redis-server)', () => {
  it('connects with authentication and fails sanitized on a wrong password', async () => {
    const port = await freePort();
    const server = await startRedis(port);
    cleanup.push(() => stopRedis(server));

    const ok = await connect(port);
    expect(ok.isReady()).toBe(true);
    expect(await ok.client.ping()).toBe('PONG');

    await expect(
      connectRedis({
        address: `127.0.0.1:${port}`,
        password: 'wrong-password',
        connectTimeoutMs: 500
      })
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof RedisError &&
        error.code === 'redis_unavailable' &&
        !error.message.includes(REDIS_PASSWORD) &&
        !error.message.includes('wrong-password')
    );

    await expect(
      connectRedis({ address: '127.0.0.1:1', password: REDIS_PASSWORD, connectTimeoutMs: 300 })
    ).rejects.toThrow(RedisError);
  });

  it('enforces fixed-window limits atomically under concurrency, per tenant', async () => {
    const port = await freePort();
    const server = await startRedis(port);
    cleanup.push(() => stopRedis(server));
    const connection = await connect(port);
    const limiter = createRateLimiter(connection, new RedisNamespace('keeco'));

    const tenantA = limiter.forTenant('tenant-a');
    const first = await tenantA.consume('login', 3, 10_000);
    expect(first).toMatchObject({ allowed: true, remaining: 2 });
    expect(first.resetAtMs).toBeGreaterThan(Date.now());
    await tenantA.consume('login', 3, 10_000);
    const third = await tenantA.consume('login', 3, 10_000);
    expect(third.allowed).toBe(true);
    const fourth = await tenantA.consume('login', 3, 10_000);
    expect(fourth).toMatchObject({ allowed: false, remaining: 0 });

    // Concurrency: 20 consumers racing for a 10-slot window — exactly 10 win.
    const results = await Promise.all(
      Array.from({ length: 20 }, () => tenantA.consume('burst', 10, 10_000))
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(10);

    // Tenant isolation: the same bucket in another tenant starts empty.
    const tenantB = limiter.forTenant('tenant-b');
    const other = await tenantB.consume('login', 3, 10_000);
    expect(other).toMatchObject({ allowed: true, remaining: 2 });

    // status() does not consume; reset() clears the window.
    const status = await tenantA.status('login', 3, 10_000);
    expect(status.allowed).toBe(false);
    await tenantA.reset('login');
    const afterReset = await tenantA.consume('login', 3, 10_000);
    expect(afterReset).toMatchObject({ allowed: true, remaining: 2 });

    // Every key the package created lives inside the namespace (test-side SCAN;
    // the package itself never scans).
    const keys: string[] = [];
    for await (const key of connection.client.scanIterator()) keys.push(String(key));
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key.startsWith('keeco:')).toBe(true);
  });

  it('expires windows via TTL and rejects invalid limiter arguments', async () => {
    const port = await freePort();
    const server = await startRedis(port);
    cleanup.push(() => stopRedis(server));
    const connection = await connect(port);
    const limiter = createRateLimiter(connection, new RedisNamespace('keeco')).forTenant(
      'ttl-tenant'
    );

    await expect(limiter.consume('bad', 0, 1_000)).rejects.toThrow(RedisError);
    await expect(limiter.consume('bad', 1, 0)).rejects.toThrow(RedisError);

    const windowMs = 250;
    expect((await limiter.consume('short', 1, windowMs)).allowed).toBe(true);
    expect((await limiter.consume('short', 1, windowMs)).allowed).toBe(false);
    await new Promise((resolveWait) => setTimeout(resolveWait, windowMs + 100));
    expect((await limiter.consume('short', 1, windowMs)).allowed).toBe(true);
  });

  it('fails fast during an outage and recovers after the server returns', async () => {
    const port = await freePort();
    let server = await startRedis(port);
    const connection = await connect(port);
    const limiter = createRateLimiter(connection, new RedisNamespace('keeco')).forTenant(
      'outage-tenant'
    );
    expect((await limiter.consume('bucket', 5, 10_000)).allowed).toBe(true);

    // Outage: fail fast (redis_closed), never silently queue or pass through.
    await stopRedis(server);
    await pollUntil(() => !connection.isReady(), 5_000, 'client to notice the outage');
    await expect(limiter.consume('bucket', 5, 10_000)).rejects.toSatisfy(
      (error: unknown) => error instanceof RedisError && error.code === 'redis_closed'
    );

    // Recovery: same port, client reconnects with bounded backoff.
    server = await startRedis(port);
    cleanup.push(() => stopRedis(server));
    await pollUntil(() => connection.isReady(), 10_000, 'client to reconnect');
    const afterRecovery = await limiter.consume('bucket', 5, 10_000);
    // The pre-outage count survived (restart with no persistence wiped it, so
    // the window restarts — the point under test is the reconnect itself).
    expect(afterRecovery.allowed).toBe(true);
  });

  it('shutdown is idempotent and later commands reject', async () => {
    const port = await freePort();
    const server = await startRedis(port);
    cleanup.push(() => stopRedis(server));
    const connection = await connectRedis({
      address: `127.0.0.1:${port}`,
      password: REDIS_PASSWORD,
      connectTimeoutMs: 1_000
    });
    const limiter = createRateLimiter(connection, new RedisNamespace('keeco')).forTenant(
      'shutdown-tenant'
    );
    expect((await limiter.consume('bucket', 5, 10_000)).allowed).toBe(true);
    await connection.close();
    await connection.close();
    expect(connection.isReady()).toBe(false);
    await expect(limiter.consume('bucket', 5, 10_000)).rejects.toSatisfy(
      (error: unknown) => error instanceof RedisError && error.code === 'redis_closed'
    );
  });
});
