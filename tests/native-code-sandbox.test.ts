import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNativeCodeSandbox } from '@keeco/execution-plane';

const available =
  process.platform === 'darwin' || (process.platform === 'linux' && existsSync('/usr/bin/bwrap'));
describe.skipIf(!available)('native personal coding provider', () => {
  let parent: string, src: string, digest: string;
  let provider: ReturnType<typeof createNativeCodeSandbox>;
  beforeEach(async () => {
    parent = await realpath(await mkdtemp(join(tmpdir(), 'keeco-native-test-')));
    src = join(parent, 'input');
    await mkdir(src);
    const files = {
      'package.json': JSON.stringify({ scripts: { test: 'node --test' } }),
      'suite.test.cjs':
        "require('node:test')('nested node process',()=>require('node:assert').equal(require('node:child_process').execFileSync(process.execPath,['-p','2+3'],{encoding:'utf8'}).trim(),'5'));\n"
    };
    const hashes = [];
    for (const [path, body] of Object.entries(files)) {
      await writeFile(join(src, path), body, { mode: 0o600 });
      hashes.push([path, createHash('sha256').update(body).digest('hex'), 0o600]);
    }
    digest = createHash('sha256')
      .update(JSON.stringify(['code-tree-v2', [], hashes]))
      .digest('hex');
    provider = createNativeCodeSandbox();
  });
  afterEach(async () => {
    provider?.readiness.close();
    await rm(parent, { recursive: true, force: true });
  });
  const run = (command: string[], expectedSourceDigest = digest, timeoutMs = 6000) =>
    provider.run({
      directory: src,
      cwd: '',
      command,
      expectedSourceDigest,
      timeoutMs,
      signal: AbortSignal.timeout(15000)
    });
  it('executes the original npm suite with child processes and verifies the exact input', async () => {
    const result = await run(['npm', 'test']);
    expect(result.stderr.text).toBe('');
    expect(result).toMatchObject({ exitCode: 0, verifiedSourceDigest: digest });
    expect(result.stdout.text).toContain('nested node process');
  });
  it('refuses a mismatched source before repository code starts', async () => {
    const result = await run(['node', '-e', "console.log('command executed')"], 'f'.repeat(64));
    expect(result.exitCode).toBe(125);
    expect(result.verifiedSourceDigest).toBeUndefined();
    expect(result.stdout.text).not.toContain('command executed');
  });
  it('confines writes, reads and direct network access to the dedicated invocation', async () => {
    const outside = join(parent, 'private');
    await writeFile(outside, 'owner');
    const result = await run([
      'node',
      '-e',
      `const fs=require('node:fs'),assert=require('node:assert/strict');
    assert.throws(()=>fs.readFileSync(process.argv[1]));assert.throws(()=>fs.writeFileSync(process.argv[1],'changed'));
    fs.mkdirSync('node_modules/@scope/credentials',{recursive:true});
    fs.writeFileSync('node_modules/@scope/credentials/index.js','package code');
    fs.writeFileSync('generated','local');const net=require('node:net');const socket=net.connect(443,'198.51.100.1');socket.on('connect',()=>process.exit(2));socket.on('error',()=>console.log('denied'));`,
      outside
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.text).toContain('denied');
    expect(await readFile(outside, 'utf8')).toBe('owner');
    expect(existsSync(join(src, 'generated'))).toBe(false);
  });
  it('reaps descendants on timeout, including attempted detached processes', async () => {
    const result = await run(
      [
        'node',
        '-e',
        `const {spawn}=require('node:child_process');for(const detached of [false,true]){const child=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{detached,stdio:'ignore'});child.on('error',()=>{});if(child.pid)console.log(child.pid);}setTimeout(()=>{},30000);`
      ],
      digest,
      900
    );
    expect(result.timedOut).toBe(true);
    expect(result.verifiedSourceDigest).toBeUndefined();
    // PID namespaces report local PIDs. Only Darwin emits host PIDs here.
    if (process.platform === 'darwin') {
      const pids = result.stdout.text.trim().split(/\s+/).map(Number);
      expect(pids[0]).toBeGreaterThan(1);
      for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
    }
  });
});
