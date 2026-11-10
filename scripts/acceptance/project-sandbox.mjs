// Run after compiling: node scripts/acceptance/project-sandbox.mjs
// Requires the runtime image and a Docker daemon sharing this host's temp directory.
// Uses synthetic files only. No database, user workspace, or provider is accessed.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ProjectWorkspaceManager } from '../../packages/execution-plane/dist/project-workspace.js';
import {
  createProjectSandbox,
  cleanupProjectSandboxes
} from '../../packages/execution-plane/dist/project-sandbox.js';

const root = await mkdtemp(path.join(tmpdir(), 'keeco-sandbox-acceptance-'));
const tree = path.join(root, 'project');
const outside = path.join(root, 'outside.txt');
const sandboxImage = process.env.KEECO_PROJECT_SANDBOX_IMAGE || 'keeco-project-runtime:local';
const manager = ProjectWorkspaceManager.forPostgres({}, { directory: root, sandboxImage });
const run = (argv, options = {}) =>
  manager.runCommand(tree, argv, { timeoutMs: 10_000, outputBytes: 4096, ...options });
try {
  await mkdir(path.join(tree, '.keeco', 'home'), { recursive: true });
  await writeFile(outside, 'outside canary');
  const normal = await run([
    'node',
    '-e',
    "require('child_process').execFileSync('node',['-e',\"require('fs').writeFileSync('child.txt','built')\"]);console.log('child complete')"
  ]);
  assert.equal(normal.exitCode, 0, normal.stderr.text);
  assert.equal(await readFile(path.join(tree, 'child.txt'), 'utf8'), 'built');
  const isolation = await run([
    'node',
    '-e',
    `
    const fs=require('fs'),assert=require('assert/strict');
    assert.throws(()=>fs.readFileSync(${JSON.stringify(outside)}));
    assert.throws(()=>fs.writeFileSync(${JSON.stringify(outside)},'escaped'));
    assert.throws(()=>fs.writeFileSync('/etc/keeco-test','escaped'));
    assert.equal(fs.existsSync('/var/run/docker.sock'),false);
    assert.equal(process.env.KEECO_SANDBOX_TEST_SECRET,undefined);
    const net=require('net'); const s=net.connect({host:'1.1.1.1',port:443});
    s.setTimeout(1000,()=>{s.destroy();console.log('isolated')});
    s.on('connect',()=>process.exit(7));s.on('error',()=>console.log('isolated'));
  `
  ]);
  assert.equal(isolation.exitCode, 0, isolation.stderr.text);
  assert.equal(await readFile(outside, 'utf8'), 'outside canary');
  const timedOut = await run(['node', '-e', 'setInterval(()=>{},1000)'], { timeoutMs: 1000 });
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.exitCode, null);
  const aborted = new globalThis.AbortController();
  aborted.abort();
  await assert.rejects(
    run(['node', '-e', "require('fs').writeFileSync('should-not-run','x')"], {
      signal: aborted.signal
    })
  );
  await assert.rejects(readFile(path.join(tree, 'should-not-run')));
  const cancellation = new globalThis.AbortController();
  const running = run(
    ['node', '-e', "require('fs').writeFileSync('started','1');setInterval(()=>{},1000)"],
    { signal: cancellation.signal }
  );
  const readyDeadline = Date.now() + 10_000;
  for (;;) {
    try {
      await readFile(path.join(tree, 'started'));
      break;
    } catch {
      if (Date.now() > readyDeadline) throw new Error('Cancellation test command did not start');
      await delay(50);
    }
  }
  cancellation.abort();
  assert.equal((await running).canceled, true);
  const orphan = await run([
    'node',
    '-e',
    `
    const child=require('child_process').spawn('node',['-e',"setInterval(()=>require('fs').appendFileSync('background.txt','x'),100)"],{detached:true,stdio:'ignore'});child.unref();
    setTimeout(()=>{},400);
  `
  ]);
  assert.equal(orphan.exitCode, 0, orphan.stderr.text);
  const before = await readFile(path.join(tree, 'background.txt'), 'utf8');
  await delay(600);
  assert.equal(await readFile(path.join(tree, 'background.txt'), 'utf8'), before);
  const identity = {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.test',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.test'
  };
  for (const argv of [
    ['git', 'init', '-q'],
    ['git', 'add', 'child.txt'],
    ['git', 'commit', '-qm', 'baseline']
  ]) {
    const result = await run(argv, { env: identity });
    assert.equal(result.exitCode, 0, result.stderr.text);
  }
  const bad = ProjectWorkspaceManager.forPostgres(
    {},
    { directory: root, sandboxImage: 'keeco-intentionally-missing:local' }
  );
  await assert.rejects(
    bad.runCommand(tree, ['node', '-e', 'process.exit(0)'], { timeoutMs: 1000, outputBytes: 4096 }),
    /project_sandbox_unavailable/
  );
  // Simulate a previous API owner disappearing without disposing its container.
  const abandoned = await createProjectSandbox({
    directory: await realpath(tree),
    cwd: '/workspace',
    argv: ['node', '-e', 'setInterval(()=>{},1000)'],
    env: {},
    image: sandboxImage,
    timeoutMs: 10_000
  });
  const child = spawn(abandoned.argv[0], abandoned.argv.slice(1), { stdio: 'ignore' });
  const closed = new Promise((resolve) => child.once('close', resolve));
  await delay(300);
  await cleanupProjectSandboxes(await realpath(tree));
  await closed;
  console.log(
    'PASS: child processes, filesystem/network isolation, timeout, cancellation, daemon cleanup, Git, unavailable-image refusal'
  );
} finally {
  await cleanupProjectSandboxes(await realpath(tree));
  await rm(root, { recursive: true, force: true });
}
