/* global AbortController */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { newEntityId } from '@keeco/ids';
import { digest } from '../../../packages/plugins/src/modules/appweave/engine/state.mjs';
import { createPluginEngine } from '../../../packages/plugins/src/modules/appweave/engine/host-adapter.mjs';
import { chromium } from 'playwright';

const upstreamRoot = process.env.APPWEAVE_UPSTREAM_ROOT;
test(
  'real Chromium capture and native context extraction use only the selected page',
  { skip: !upstreamRoot, timeout: 60000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'appweave-browser-test-'));
    const server = createServer((req, res) => {
      if (req.url.startsWith('/api')) {
        res.setHeader('Content-Type', 'application/json');
        res.end('{"items":[{"id":1,"name":"fixture"}]}');
        return;
      }
      res.setHeader('Content-Type', 'text/html');
      res.end(
        '<!doctype html><html><head><title>Fixture</title></head><body><h1>Items</h1><button id="load">Read items</button><div id="items"></div><script>document.querySelector("button").onclick=()=>fetch("/api/items",{headers:{Authorization:"Bearer fixture-secret"}}).then(r=>r.json()).then(x=>document.querySelector("#items").textContent=JSON.stringify(x));setInterval(()=>document.querySelector("button").click(),200);</script></body></html>'
      );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const address = `http://127.0.0.1:${server.address().port}`;
    await page.goto(address);
    const unrelated = await context.newPage();
    await unrelated.goto(address + '/unrelated');
    let checks = 0;
    const engine = await createPluginEngine({
      evidenceDirectory: root,
      configuration: {
        upstreamRoot,
        upstreamSeal: digest(await readFile(join(upstreamRoot, 'keeco-source-seal.json')))
      }
    });
    const call = async (toolName, args, extra = {}) =>
      (
        await engine.call({
          toolName,
          arguments: args,
          invocationId: newEntityId(),
          signal: new AbortController().signal,
          assertCurrent: async () => {
            checks++;
          },
          ...extra
        })
      ).structuredContent.result;
    try {
      const captured = await call(
        'appweave.capture',
        { resourceId: newEntityId(), mode: 'record', durationMs: 1200 },
        { page }
      );
      assert.equal(captured.state, 'done');
      assert.equal(captured.detail.profiles.length, 1);
      assert.ok(captured.detail.profiles[0].networkEventCount > 0);
      assert.ok(checks > 5);
      const evidence = await call('appweave.task.inspect', { taskId: captured.id });
      const network = evidence.files.find((f) => f.path.endsWith('/network.jsonl'));
      assert.ok(network);
      const networkRead = await call('appweave.evidence.read', {
        taskId: captured.id,
        path: network.path
      });
      assert.ok(!networkRead.content.includes('fixture-secret'));
      assert.ok(networkRead.content.includes('***REDACTED***'));
      const denied = await call('appweave.task.read', {
        taskId: captured.id,
        path: network.path
      });
      assert.equal(denied.code, 'appweave_material_scope_denied');
      assert.equal(denied.state, 'rejected');
      assert.equal(denied.content, undefined);

      const prepared = await call('appweave.context.prepare', { evidenceIds: [captured.id] });
      assert.ok(prepared.detail.pages > 0);
      const rejected = await call('appweave.task.collect', { taskId: prepared.id });
      assert.equal(rejected.code, 'appweave_validation_failed');
      assert.equal(rejected.state, 'waiting_agent');
      assert.equal(rejected.taskId, prepared.id);
      assert.ok(rejected.reason);
      const inspected = await call('appweave.task.inspect', { taskId: prepared.id });
      const pages = inspected.files.filter((f) => f.path.endsWith('/inputs/page.json'));
      assert.ok(pages.length > 0);
      for (const file of pages) {
        const material = await call('appweave.task.read', { taskId: prepared.id, path: file.path });
        assert.ok(!material.content.includes('/unrelated'));
        const resultPath = file.path.replace('/inputs/page.json', '/output/concepts.json');
        const endpoints = await call('appweave.task.read', {
          taskId: prepared.id,
          path: file.path.replace('page.json', 'endpoints.jsonl')
        });
        const refs = JSON.parse(endpoints.content)
          .map((endpoint) => endpoint.ref)
          .filter(Boolean);
        const concepts = refs.length
          ? [
              {
                canonical_name: 'Fixture item',
                concept_type: 'business_entity',
                description: 'An item returned by the fixture API',
                evidence_refs: refs,
                api_refs: refs
              },
              {
                canonical_name: 'Fixture item-read',
                concept_type: 'operation',
                belongs_to_entity: 'Fixture item',
                description: 'Read fixture items',
                evidence_refs: refs,
                api_refs: refs
              }
            ]
          : [];

        await call('appweave.task.write', {
          taskId: prepared.id,
          path: resultPath,
          content: JSON.stringify({
            concepts,
            notes: [
              'Deterministic concepts grounded in fixture API references; this does not evaluate model quality.'
            ]
          }),
          expectedDigest: null
        });
        await assert.rejects(
          call('appweave.task.write', {
            taskId: prepared.id,
            path: resultPath,
            content: '{}',
            expectedDigest: null
          }),
          /revision_conflict/
        );
      }
      const collected = await call('appweave.task.collect', { taskId: prepared.id });
      assert.equal(collected.state, 'done');
      assert.ok(collected.detail.entities > 0);
      assert.ok(collected.detail.operations > 0);
      // Repeated recording must not leave an exposed-function collision or stale listeners.
      const repeated = await call(
        'appweave.capture',
        { resourceId: newEntityId(), mode: 'record', durationMs: 1000 },
        { page }
      );
      assert.equal(repeated.state, 'done');
    } finally {
      await engine.dispose();
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
      await rm(root, { recursive: true, force: true });
    }
  }
);
