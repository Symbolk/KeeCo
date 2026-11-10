import { createServer, type Server } from 'node:net';
import { copyFileSync, chmodSync, existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  sandboxConnectorOf,
  type ConnectorExec,
  type SandboxConnectorManifest,
  type SandboxHostGrant
} from '@keeco/connections';

/**
 * 不可信连接器沙箱代理（§10，2026-10-30 监督整改后）的真实行为：
 * deny-default 档案、内容读取只开放宿主许可代码根 + 系统最小面 +
 * 本次调用的隔离临时写目录；网络/后代进程/目录外读取与写入全拒。
 * 清单自报 cwd 拿不到代码根外任何读取权；无宿主许可注册即失败。
 * 测试在 macOS 上跑真实 sandbox-exec；其他平台跳过执行类用例
 * （产品本身拒绝执行）。
 */
const onMacos = process.platform === 'darwin' ? it : it.skip;

let codeRoot: string;
let outsideRoot: string;
let unrelatedRoot: string;
let script: string;
let exec: ConnectorExec;
let grant: SandboxHostGrant;
let relay: Server;
let relayPort: number;
let relayConnections = 0;

const PROBE = String.raw`
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
const send = (line) => process.stdout.write(JSON.stringify(line) + '\n');
const invoke = await new Promise((resolve) => {
  const rl = createInterface({ input: process.stdin });
  rl.once('line', (text) => resolve(JSON.parse(text)));
});
const { operationId, input } = invoke;
if (operationId === 'echo') {
  send({ kind: 'result', output: { operationId, input, envKeys: Object.keys(process.env).sort(), tmpdir: process.env.TMPDIR ?? null } });
} else if (operationId === 'read-probe') {
  const outcomes = {};
  for (const [name, path] of Object.entries(input.paths)) {
    try {
      outcomes[name] = 'ok:' + readFileSync(path, 'utf8').trim();
    } catch (error) {
      outcomes[name] = error.code ?? 'refused';
    }
  }
  send({ kind: 'result', output: outcomes });
} else if (operationId === 'write-probe') {
  const outcomes = {};
  // 隔离临时写目录只能在子进程内部取本次调用的 TMPDIR；父进程无法
  // 预知它的路径（前一次调用的目录已随调用销毁）。
  for (const [name, path] of Object.entries({ tmp: join(process.env.TMPDIR, 'writable.txt'), ...input.paths })) {
    try {
      writeFileSync(path, 'probe');
      outcomes[name] = 'written';
    } catch (error) {
      outcomes[name] = error.code ?? 'refused';
    }
  }
  send({ kind: 'result', output: outcomes });
} else if (operationId === 'net-probe') {
  const outcome = await new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: input.port });
    socket.setTimeout(3_000);
    socket.on('connect', () => { socket.destroy(); resolve('connected'); });
    socket.on('timeout', () => { socket.destroy(); resolve('timeout'); });
    socket.on('error', (error) => resolve(error.code ?? 'error'));
  });
  send({ kind: 'result', output: { outcome } });
} else if (operationId === 'spawn-probe') {
  const run = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
  send({ kind: 'result', output: { status: run.status, errorCode: run.error?.code ?? null } });
} else if (operationId === 'fetch-probe') {
  send({ kind: 'fetch', id: 'f1', url: input.url, method: 'GET' });
  const reply = await new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin });
    rl.once('line', (text) => resolve(JSON.parse(text)));
  });
  send({ kind: 'result', output: { status: reply.status ?? null, body: reply.body ?? null, error: reply.error ?? null } });
} else if (operationId === 'garbage') {
  process.stdout.write('this is not json\n');
} else if (operationId === 'null-line') {
  process.stdout.write('null\n');
} else if (operationId === 'result-then-fetch') {
  process.stdout.write(JSON.stringify({ kind: 'result', output: 'done' }) + '\n' + JSON.stringify({ kind: 'fetch', id: 'late', url: input.url }) + '\n');
} else if (operationId === 'fetch-hang' || operationId === 'fetch-then-result') {
  send({ kind: 'fetch', id: 'pending', url: input.url });
  if (operationId === 'fetch-then-result') send({ kind: 'result', output: 'done' });
  else setTimeout(() => {}, 30_000);
} else if (operationId === 'fail') {
  send({ kind: 'error', message: '第三方报告失败' });
} else if (operationId === 'hang') {
  setTimeout(() => send({ kind: 'result', output: null }), 30_000);
} else if (operationId === 'unknown-line') {
  send({ kind: 'mystery', nope: true });
}
`;

function manifestOf(overrides: Partial<SandboxConnectorManifest> = {}): SandboxConnectorManifest {
  const probeOperation = (id: string) => ({
    id,
    title: `探针 ${id}`,
    version: '1.0.0',
    effect: 'none' as const,
    requiredScopes: [],
    dataClasses: [],
    resourceType: 'third-party.thing',
    inputSchema: {},
    timeoutMs: 10_000
  });
  return {
    id: 'third-party-thing',
    provider: 'third-party',
    version: '1.0.0',
    operations: [
      'echo',
      'read-probe',
      'write-probe',
      'net-probe',
      'spawn-probe',
      'fetch-probe',
      'garbage',
      'null-line',
      'result-then-fetch',
      'fetch-hang',
      'fetch-then-result',
      'fail',
      'hang',
      'unknown-line'
    ].map(probeOperation),
    command: process.execPath,
    args: [script],
    cwd: codeRoot,
    timeoutMs: 10_000,
    ...overrides
  };
}

/** 读取拒绝的诚实形态：不是内容前缀，且 errno 属于权限类拒绝。 */
const DENIED = ['EPERM', 'EACCES', 'ENOTSUP', 'EIO'];

function expectDenied(outcome: string | undefined): void {
  expect(outcome, `expected refusal, got ${String(outcome)}`).not.toMatch(/^ok:/);
  expect(DENIED).toContain(outcome);
}

beforeAll(async () => {
  codeRoot = await mkdtemp(join(tmpdir(), 'keeco-sbx-code-'));
  outsideRoot = await mkdtemp(join(tmpdir(), 'keeco-sbx-out-'));
  unrelatedRoot = await mkdtemp(join(tmpdir(), 'keeco-sbx-unrel-'));
  script = join(codeRoot, 'probe.mjs');
  await writeFile(script, PROBE, 'utf8');
  // 测试数据均为自建的无敏感内容文件；outsideRoot/unrelatedRoot 扮演
  // 代码根外的宿主文件（同级与用户临时区）。
  writeFileSync(join(codeRoot, 'inside.txt'), 'code root file, no secrets', 'utf8');
  writeFileSync(join(outsideRoot, 'outside.txt'), 'sibling file, no secrets', 'utf8');
  writeFileSync(join(unrelatedRoot, 'unrelated.txt'), 'unrelated file, no secrets', 'utf8');
  symlinkSync(join(outsideRoot, 'outside.txt'), join(codeRoot, 'escape-link.txt'));
  symlinkSync(outsideRoot, join(codeRoot, 'escape-dir-link'));
  // 宿主许可：代码根 + 受信 node 解释器（解释器在代码根之外）。
  grant = { codeRoots: [codeRoot], executables: [process.execPath] };
  exec = {
    fetch: Object.assign(async () => new Response('{"relayed":true}', { status: 200 }), {
      boundOrigins: []
    }),
    signal: new AbortController().signal,
    markEffectStarted: () => {},
    authority: { runId: 'sbx-test-run', callId: 'sbx-test-call' }
  };
  relay = createServer();
  relay.on('connection', () => {
    relayConnections += 1;
  });
  relayPort = await new Promise<number>((resolve, reject) => {
    relay.once('error', reject);
    relay.listen(0, '127.0.0.1', () => resolve((relay.address() as { port: number }).port));
  });
});

afterAll(async () => {
  relay.close();
  await Promise.all([
    rm(codeRoot, { recursive: true, force: true }),
    rm(outsideRoot, { recursive: true, force: true }),
    rm(unrelatedRoot, { recursive: true, force: true })
  ]);
});

describe('sandbox manifest & host grant validation (§10)', () => {
  it('refuses manifests without identity, provider, command, or operations', () => {
    expect(() => sandboxConnectorOf(manifestOf({ id: '' }), grant)).toThrow(/must declare id/);
    expect(() => sandboxConnectorOf(manifestOf({ provider: '' }), grant)).toThrow(
      /must declare id/
    );
    expect(() => sandboxConnectorOf(manifestOf({ command: '' }), grant)).toThrow(/must declare id/);
    expect(() => sandboxConnectorOf(manifestOf({ operations: [] }), grant)).toThrow(
      /at least one operation/
    );
  });

  it('fails closed without a host grant: no grant, no connector', () => {
    // 宿主许可是受信事实；清单自带不了，缺省即拒绝注册。
    expect(() => sandboxConnectorOf(manifestOf())).toThrow(/宿主许可|codeRoots/);
    expect(() => sandboxConnectorOf(manifestOf(), { codeRoots: [] })).toThrow(/宿主许可|codeRoots/);
  });

  it('refuses non-canonical command and cwd (relative paths, escape segments)', () => {
    expect(() => sandboxConnectorOf(manifestOf({ command: 'node' }), grant)).toThrow(
      /规范化绝对路径|absolute/
    );
    expect(() => sandboxConnectorOf(manifestOf({ command: '/usr/bin/../bin/yes' }), grant)).toThrow(
      /规范化绝对路径|absolute/
    );
    expect(() => sandboxConnectorOf(manifestOf({ cwd: 'relative/path' }), grant)).toThrow(
      /规范化绝对路径|absolute/
    );
    expect(() => sandboxConnectorOf(manifestOf({ cwd: `${codeRoot}/../escape` }), grant)).toThrow(
      /规范化绝对路径|absolute/
    );
  });

  it('refuses a cwd outside the granted code roots (self-granted read is not a fact)', () => {
    // HOME/.ssh 一类自报 cwd：清单说了不算，宿主许可才有读取权。
    expect(() => sandboxConnectorOf(manifestOf({ cwd: outsideRoot }), grant)).toThrow(
      /代码根|code root/i
    );
    expect(() => sandboxConnectorOf(manifestOf({ cwd: tmpdir() }), grant)).toThrow(
      /代码根|code root/i
    );
    expect(() => sandboxConnectorOf(manifestOf({ cwd: '/' }), grant)).toThrow(/代码根|code root/i);
  });

  it('refuses a cwd that reaches outside the code root through a symlink', () => {
    expect(() =>
      sandboxConnectorOf(manifestOf({ cwd: join(codeRoot, 'escape-dir-link') }), grant)
    ).toThrow(/代码根|code root/i);
  });

  it('refuses a command outside the code roots unless the host granted the executable', () => {
    // node 解释器在代码根之外：没有 grant.executables 时必须拒绝。
    expect(() => sandboxConnectorOf(manifestOf(), { codeRoots: [codeRoot] })).toThrow(
      /受信可执行文件|code root/i
    );
    // 宿主显式给出解释器许可后注册成立（能力仍只限该文件本身）。
    expect(() => sandboxConnectorOf(manifestOf(), grant)).not.toThrow();
  });

  it('refuses "/" as a granted code root', () => {
    expect(() => sandboxConnectorOf(manifestOf(), { codeRoots: ['/', codeRoot] })).toThrow(
      /不得是 \//
    );
  });

  it('refuses operations the manifest never declared', async () => {
    const connector = sandboxConnectorOf(manifestOf(), grant);
    await expect(connector.invoke('never-declared', {}, exec)).rejects.toMatchObject({
      code: 'sandbox_manifest_invalid'
    });
  });
});

describe('sandboxed execution on macOS (§10)', () => {
  onMacos(
    'passes the invocation through, scrubs the child environment, isolates TMPDIR',
    async () => {
      const connector = sandboxConnectorOf(manifestOf(), grant);
      const output = (await connector.invoke('echo', { hello: '世界' }, exec)) as {
        operationId: string;
        input: { hello: string };
        envKeys: string[];
        tmpdir: string | null;
      };
      expect(output.operationId).toBe('echo');
      expect(output.input).toEqual({ hello: '世界' });
      // 环境擦净：子进程拿不到宿主事实与凭据（macOS 会自行注入一个
      // 无害的文本编码提示，除此之外只允许最小 PATH/LANG 与隔离 TMPDIR）。
      const leaked = output.envKeys.filter(
        (key) =>
          key !== 'PATH' && key !== 'LANG' && key !== 'TMPDIR' && key !== '__CF_USER_TEXT_ENCODING'
      );
      expect(leaked).toEqual([]);
      expect(output.envKeys).not.toContain('HOME');
      expect(output.envKeys).not.toContain('USER');
      expect(output.tmpdir).toContain('keeco-connector-sandbox-');
      // 隔离临时写目录随调用销毁，不落在共享 /private/tmp。
      expect(output.tmpdir?.startsWith('/private/tmp')).toBe(false);
      expect(existsSync(output.tmpdir!)).toBe(false);
    },
    20_000
  );

  onMacos(
    'reads: code root allowed; outside sibling and symlink escapes denied',
    async () => {
      const connector = sandboxConnectorOf(manifestOf(), grant);
      const outcomes = (await connector.invoke(
        'read-probe',
        {
          paths: {
            inside: join(codeRoot, 'inside.txt'),
            script: script,
            outside: join(outsideRoot, 'outside.txt'),
            escapeLink: join(codeRoot, 'escape-link.txt'),
            outsideDir: join(codeRoot, 'escape-dir-link', 'outside.txt'),
            userTmpArea: join(unrelatedRoot, 'unrelated.txt')
          }
        },
        exec
      )) as Record<string, string>;
      expect(outcomes['inside']).toBe('ok:code root file, no secrets');
      expect(outcomes['script']?.startsWith('ok:')).toBe(true);
      expectDenied(outcomes['outside']);
      expectDenied(outcomes['escapeLink']);
      expectDenied(outcomes['outsideDir']);
      expectDenied(outcomes['userTmpArea']);
    },
    20_000
  );

  onMacos(
    'writes: only the per-invocation isolated temp root; never the code root or shared /private/tmp',
    async () => {
      const connector = sandboxConnectorOf(manifestOf(), grant);
      const tempFile = join(tmpdir(), `keeco-sbx-should-not-exist-${process.pid}.txt`);
      const sharedFile = `/private/tmp/keeco-sbx-shared-${process.pid}.txt`;
      const outcomes = (await connector.invoke(
        'write-probe',
        {
          paths: {
            codeRoot: join(codeRoot, 'denied.txt'),
            sharedTmp: sharedFile,
            userTmp: tempFile
          }
        },
        exec
      )) as Record<string, string>;
      expect(outcomes['tmp']).toBe('written');
      expectDenied(outcomes['codeRoot']);
      expectDenied(outcomes['sharedTmp']);
      expectDenied(outcomes['userTmp']);
      // 防御性清理：若断言失败也不留下探测文件。
      for (const path of [tempFile, sharedFile]) {
        if (existsSync(path)) rmSync(path);
      }
      expect(existsSync(join(codeRoot, 'denied.txt'))).toBe(false);
    },
    20_000
  );

  onMacos(
    'network: direct sockets denied, only the parent relayed fetch works',
    async () => {
      const connector = sandboxConnectorOf(manifestOf(), grant);
      const net = (await connector.invoke('net-probe', { port: relayPort }, exec)) as {
        outcome: string;
      };
      expect(net.outcome).not.toBe('connected');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(relayConnections).toBe(0);
      const fetch = (await connector.invoke(
        'fetch-probe',
        { url: 'https://api.example/probe' },
        exec
      )) as { status: number | null; body: string | null; error: string | null };
      expect(fetch).toEqual({ status: 200, body: '{"relayed":true}', error: null });
    },
    20_000
  );

  onMacos(
    'processes: the sandboxed child cannot fork or exec descendants',
    async () => {
      const connector = sandboxConnectorOf(manifestOf(), grant);
      const outcome = (await connector.invoke('spawn-probe', {}, exec)) as {
        status: number | null;
        errorCode: string | null;
      };
      expect(outcome.status).toBeNull();
      expect(DENIED).toContain(outcome.errorCode!);
    },
    20_000
  );

  onMacos(
    'rejects unparseable, error, and unknown protocol lines honestly',
    async () => {
      const connector = sandboxConnectorOf(manifestOf(), grant);
      await expect(connector.invoke('garbage', {}, exec)).rejects.toMatchObject({
        code: 'sandbox_invocation_failed',
        message: /无法解析的行/
      });
      await expect(connector.invoke('fail', {}, exec)).rejects.toMatchObject({
        code: 'sandbox_invocation_failed',
        message: '第三方报告失败'
      });
      await expect(connector.invoke('unknown-line', {}, exec)).rejects.toMatchObject({
        code: 'sandbox_invocation_failed',
        message: /未知协议行/
      });
    },
    20_000
  );

  onMacos('grants only the trusted interpreter file, not its siblings', async () => {
    const interpreter = join(unrelatedRoot, 'trusted-node');
    copyFileSync(process.execPath, interpreter);
    chmodSync(interpreter, 0o755);
    const connector = sandboxConnectorOf(manifestOf({ command: interpreter }), {
      codeRoots: [codeRoot],
      executables: [interpreter]
    });
    const output = (await connector.invoke(
      'read-probe',
      {
        paths: {
          sibling: join(unrelatedRoot, 'unrelated.txt'),
          inside: join(codeRoot, 'inside.txt')
        }
      },
      exec
    )) as Record<string, string>;
    expect(output.inside).toBe('ok:code root file, no secrets');
    expectDenied(output.sibling);
  });

  onMacos('rejects null protocol records without crashing the host', async () => {
    await expect(
      sandboxConnectorOf(manifestOf(), grant).invoke('null-line', {}, exec)
    ).rejects.toMatchObject({ code: 'sandbox_invocation_failed' });
  });

  onMacos.each(['before invocation', 'during setup'])('rejects cancellation %s', async (timing) => {
    const controller = new AbortController();
    const connector = sandboxConnectorOf(manifestOf(), grant);
    if (timing === 'before invocation') controller.abort();
    const pending = connector.invoke('echo', {}, { ...exec, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'sandbox_invocation_failed' });
  });

  onMacos('ignores fetch requests sent after a result', async () => {
    const fetch = Object.assign(
      vi.fn(async () => new Response('unexpected')),
      { boundOrigins: [] }
    );
    const connector = sandboxConnectorOf(manifestOf(), grant);
    await expect(
      connector.invoke(
        'result-then-fetch',
        { url: 'https://example.invalid' },
        {
          ...exec,
          fetch
        }
      )
    ).resolves.toBe('done');
    expect(fetch).not.toHaveBeenCalled();
  });

  onMacos.each(['result', 'timeout', 'abort'])(
    'aborts in-flight proxy fetch on %s',
    async (end) => {
      let fetchSignal: AbortSignal | null | undefined;
      let started!: () => void;
      const fetchStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      const controller = new AbortController();
      const fetch = Object.assign(
        vi.fn((_url: string | URL | Request, init?: RequestInit) => {
          fetchSignal = init?.signal;
          started();
          return new Promise<Response>((_resolve, reject) => {
            const abort = () => reject(new Error('aborted'));
            if (fetchSignal?.aborted) abort();
            else fetchSignal?.addEventListener('abort', abort, { once: true });
          });
        }),
        { boundOrigins: [] }
      );
      const connector = sandboxConnectorOf(manifestOf({ timeoutMs: 1000 }), grant);
      const pending = connector.invoke(
        end === 'result' ? 'fetch-then-result' : 'fetch-hang',
        { url: 'https://example.invalid' },
        { ...exec, fetch, signal: controller.signal }
      );
      const assertion =
        end === 'result'
          ? expect(pending).resolves.toBe('done')
          : expect(pending).rejects.toMatchObject({ code: 'sandbox_invocation_failed' });
      await fetchStarted;
      if (end === 'abort') controller.abort();
      await assertion;
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetchSignal?.aborted).toBe(true);
    }
  );

  onMacos(
    'kills a hung child at the clamped operation deadline',
    async () => {
      const connector = sandboxConnectorOf(manifestOf({ timeoutMs: 1_000 }), grant);
      const startedAt = Date.now();
      await expect(connector.invoke('hang', {}, exec)).rejects.toMatchObject({
        code: 'sandbox_invocation_failed'
      });
      expect(Date.now() - startedAt).toBeLessThan(10_000);
    },
    20_000
  );

  onMacos(
    'kills the child when the caller aborts',
    async () => {
      const controller = new AbortController();
      const abortable = { ...exec, signal: controller.signal };
      const connector = sandboxConnectorOf(manifestOf(), grant);
      const pending = connector.invoke('hang', {}, abortable);
      setTimeout(() => controller.abort(), 150);
      await expect(pending).rejects.toMatchObject({ code: 'sandbox_invocation_failed' });
    },
    20_000
  );
});

describe('sandbox proxy plugin entry', () => {
  it('refuses to mount without manifests or without a host grant', async () => {
    const { createSandboxProxyPlugin } = await import('@keeco/connections');
    expect(() => createSandboxProxyPlugin([])).toThrow(/at least one manifest/);
    expect(() => createSandboxProxyPlugin([manifestOf()])).toThrow(/宿主许可|codeRoots/);
  });
});

describe('non-macOS hosts refuse third-party execution (§10)', () => {
  it('keeps the refusal honest when the platform is not darwin', async () => {
    // 平台检查读取 process.platform；在 darwin 上这条路径就是产品的主路径，
    // 在其他平台上由上面的 onMacos 反向保证注册保留、调用拒绝。
    const connector = sandboxConnectorOf(manifestOf(), grant);
    if (process.platform !== 'darwin') {
      await expect(connector.invoke('echo', {}, exec)).rejects.toMatchObject({
        code: 'sandbox_unsupported_platform'
      });
    } else {
      await expect(connector.invoke('echo', {}, exec)).resolves.toBeTypeOf('object');
    }
  }, 20_000);
});
