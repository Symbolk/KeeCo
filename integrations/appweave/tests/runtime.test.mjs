/* global AbortController */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp, symlink, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
import { runtimeTools } from '../../../packages/plugins/src/modules/appweave/runtime/contract.mjs';

test(
  'generated skill executes in OS isolation through the existing authenticated tab',
  { skip: process.platform !== 'darwin', timeout: 90000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'weave-runtime-test-'));
    const requests = [];
    const server = createServer((req, res) => {
      requests.push({ method: req.method, url: req.url, cookie: req.headers.cookie });
      res.setHeader('Content-Type', req.url === '/' ? 'text/html' : 'application/json');
      res.end(
        req.url === '/'
          ? '<h1>Existing tab</h1>'
          : JSON.stringify({
              name: 'Actual fixture item',
              authenticated: req.headers.cookie === 'test_session=owned'
            })
      );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    await context.addCookies([{ name: 'test_session', value: 'owned', url: origin }]);
    const page = await context.newPage();
    await page.goto(origin);
    const source = join(root, 'skill');
    await mkdir(join(source, 'src'), { recursive: true });
    await writeFile(join(root, 'private.txt'), 'host-secret');
    const manifest = {
      id: 'fixture-items',
      site: { baseUrl: origin },
      operations: [
        { id: 'read', description: 'Read', effect: 'read', inputSchema: { type: 'object' } },
        { id: 'write', description: 'Write', effect: 'write', inputSchema: { type: 'object' } }
      ]
    };
    await cp(
      new URL('../../../packages/plugins/src/modules/appweave/runtime', import.meta.url),
      join(root, 'runtime'),
      { recursive: true }
    );
    await writeFile(join(source, 'skill.json'), JSON.stringify(manifest));
    await symlink(
      dirname(dirname(createRequire(import.meta.url).resolve('tsx/package.json'))),
      join(root, 'node_modules'),
      'dir'
    );
    await writeFile(
      join(source, 'src/index.ts'),
      `
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
export const operations = Object.fromEntries(['read', 'write'].map(operationId => [operationId, async (input, ctx) => {
  if (input.method) return await fetch(ctx.site.baseUrl + '/api/items', { method: input.method });
  if (input.external) return await fetch('https://example.org/');
  if (input.doubleWrite) { await fetch(ctx.site.baseUrl + '/api/items', { method: 'POST' }); await fetch(ctx.site.baseUrl + '/api/items', { method: 'POST' }); }
  let filesDenied = false, forkDenied = false;
  try { await readFile(${JSON.stringify(join(root, 'private.txt'))}); } catch { filesDenied = true; }
  try { execFileSync('/usr/bin/true'); } catch { forkDenied = true; }
  const networkDenied = await new Promise(resolve => { const r = request(ctx.site.baseUrl, () => resolve(false)); r.on('error', () => resolve(true)); r.end(); });
  let state = 0;
  try { state = Number(await readFile(ctx.stateDir + '/count', 'utf8')); } catch {}
  await writeFile(ctx.stateDir + '/count', String(state + 1));
  const response = await fetch(ctx.site.baseUrl + '/api/items');
  const data = await response.json();
  return { runId: ctx.runId, operationId, status: 'success', complete: true, data: { ...data, filesDenied, forkDenied, networkDenied, state } };
}]));`
    );
    const { createPluginEngine } = await import(
      pathToFileURL(join(root, 'runtime/host-adapter.mjs')).href
    );
    const engine = await createPluginEngine({
      configuration: { skillRoot: source },
      evidenceDirectory: join(root, 'evidence')
    });
    const call = (input, extra = {}) =>
      engine.call({
        toolName: 'appweave.run.read',
        arguments: { resourceId: newEntityId(), input },
        invocationId: newEntityId(),
        signal: new AbortController().signal,
        assertCurrent: async () => {},
        page,
        ...extra
      });
    try {
      assert.equal(runtimeTools(manifest).length, 2);
      const invocationId = 'provider-call_id/opaque:001';
      const first = await call({}, { invocationId });
      assert.deepEqual(first.structuredContent.result.data, {
        name: 'Actual fixture item',
        authenticated: true,
        filesDenied: true,
        forkDenied: true,
        networkDenied: true,
        state: 0
      });
      const count = requests.length;
      assert.deepEqual(await call({}, { invocationId }), first);
      assert.equal(requests.length, count, 'completed invocation is not replayed');
      assert.equal(
        (await call({}, { invocationId, runId: newEntityId() })).structuredContent.result.data
          .state,
        1
      );
      await assert.rejects(call({ method: 'POST' }), /write_denied/);
      await assert.rejects(call({ external: true }), /cross_origin/);
      const uncertain = newEntityId();
      await assert.rejects(
        call({ doubleWrite: true }, { toolName: 'appweave.run.write', invocationId: uncertain }),
        /already_attempted/
      );
      assert.equal(requests.filter((r) => r.method === 'POST').length, 1);
      await assert.rejects(
        call({}, { toolName: 'appweave.run.write', invocationId: uncertain }),
        /outcome_unknown/
      );
      await assert.rejects(
        call(
          {},
          {
            assertCurrent: async () => {
              throw Error('revoked');
            }
          }
        ),
        /revoked/
      );
      assert.equal(context.pages().length, 1);
    } finally {
      await engine.dispose();
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(root, { recursive: true, force: true });
    }
  }
);
