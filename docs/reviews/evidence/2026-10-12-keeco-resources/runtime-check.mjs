// Pure source-level runtime checks, no database, network listener or model calls.
import { build } from '../../../../node_modules/esbuild/lib/main.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { sourceAliases } from './source-aliases.mjs';
const scratch = await mkdtemp(resolve(tmpdir(), 'keeco-runtime-review-'));
const results = {};
try {
  await build({
    stdin: {
      contents: `
      export { registerSessionEventRoutes } from './apps/api/src/session-events.ts';
      export { SessionContextService } from './packages/session/src/context.ts';
      export { enforceTpmGate, createTpmAccountingClient } from './packages/execution-plane/src/model-governance.ts';
      export { QuotaGuard, createInMemoryRateWindows } from './packages/quota/src/index.ts';
    `,
      resolveDir: process.cwd(),
      loader: 'ts'
    },
    outfile: `${scratch}/source.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    alias: sourceAliases(),
    logLevel: 'silent'
  });
  const mod = await import(`${scratch}/source.mjs`);
  {
    // Page reads are bounded, but the snapshot loops through ALL historical pages.
    const count = 3000;
    let inputsRead = 0,
      inputPages = 0,
      itemPages = 0;
    const service = new mod.SessionContextService({
      admission: {
        listInputs: async (_s, _id, opts) => {
          inputPages++;
          const page = Array.from(
            { length: Math.max(0, Math.min(opts.limit, count - opts.afterSeq)) },
            (_, i) => ({
              id: `fixture-${opts.afterSeq + i + 1}`,
              inputSeq: opts.afterSeq + i + 1,
              actorType: 'human',
              status: 'processed',
              kind: 'advance',
              content: { text: 'x'.repeat(100) },
              claim: null,
              targetRunId: null
            })
          );
          inputsRead += page.length;
          return page;
        }
      },
      store: {
        listItems: async () => {
          itemPages++;
          return [];
        },
        getSession: async () => null
      },
      runs: { getRun: async () => null }
    });
    const snapshot = await service.buildSnapshot({ tenantId: 'fixture-only' }, 'fixture-only', {
      budgets: { inputChars: 1, agentChars: 1, noticeCount: 1 }
    });
    results.historySnapshot = {
      inputsRead,
      inputPages,
      itemPages,
      sectionCount: snapshot.sections.length,
      characters: snapshot.sections.reduce((n, section) => n + section.text.length, 0)
    };
    assert.equal(inputsRead, count);
  }
  {
    const routes = new Map();
    const gate = Promise.withResolvers();
    let listener,
      visibilityCalls = 0,
      previewsWritten = 0;
    const raw = new EventEmitter();
    Object.assign(raw, {
      writableLength: 0,
      writeHead() {},
      flushHeaders() {},
      end() {},
      write(frame) {
        if (frame.includes('"kind":"preview"')) previewsWritten++;
        return true;
      }
    });
    const reply = {
      raw,
      hijack() {},
      code() {
        return this;
      },
      send() {
        return this;
      }
    };
    mod.registerSessionEventRoutes(
      { get: (path, handler) => routes.set(path, handler), addHook() {} },
      {
        store: {
          getSession: async () => ({
            lifecycle: 'open',
            ownerType: 'human',
            ownerId: 'owner',
            policyRevision: 0
          }),
          listMemberships: async () => [
            {
              principalType: 'human',
              principalId: 'owner',
              role: 'owner',
              status: 'active',
              historyGrant: true,
              historyFromInputSeq: 0
            }
          ]
        },
        reader: {
          pageWithReason: async () => ({
            page: { events: [], cursor: 'stable', policyRevision: 0 }
          })
        },
        projection: {},
        hub: {
          subscribe: (_id, fn) => {
            listener = fn;
            return () => {};
          }
        },
        resolveActor: () => ({ tenantId: 'fixture-only', userId: 'owner' }),
        previewVisible: async () => {
          visibilityCalls++;
          await gate.promise;
          return true;
        },
        pollIntervalMs: 100000,
        heartbeatMs: 100000
      }
    );
    try {
      await routes.get('/api/v1/sessions/:sessionId/events')(
        {
          params: { sessionId: 'fixture-only' },
          query: { stream: '1' },
          headers: {},
          id: 'fixture-only'
        },
        reply
      );
      assert.equal(typeof listener, 'function');
      for (let i = 0; i < 1000; i++)
        listener({ itemId: `message:run:${i}`, runId: 'run', text: 'x'.repeat(1024) });
      await new Promise((resolve) => setImmediate(resolve));
      const beforeRelease = { visibilityCalls, previewsWritten, socketBytes: raw.writableLength };
      gate.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      results.previewQueue = {
        emitted: 1000,
        beforeRelease,
        previewsWrittenAfterRelease: previewsWritten
      };
      assert.equal(previewsWritten, 1000);
    } finally {
      gate.resolve();
      raw.emit('close');
    }
  }
  {
    const quota = new mod.QuotaGuard(mod.createInMemoryRateWindows());
    const binding = {
      model: { tenantId: 'fixture-only' },
      provider: { id: 'fixture-only', tpmLimit: 100 }
    };
    await Promise.all(Array.from({ length: 20 }, () => mod.enforceTpmGate(quota, binding)));
    const client = mod.createTpmAccountingClient(
      {
        id: 'fake',
        generate: async () => ({ content: '', toolCalls: [], usage: { totalTokens: 10 } })
      },
      quota,
      binding
    );
    await Promise.all(Array.from({ length: 20 }, () => client.generate({})));
    const status = await quota.peekRequest({
      tenantId: 'fixture-only',
      subject: 'provider:fixture-only:tpm',
      limit: 100,
      windowMs: 60000
    });
    results.tpmAdmission = {
      limit: 100,
      admittedBeforeSettlement: 20,
      actualTokens: 200,
      subsequentAllowed: status.allowed
    };
    assert.equal(status.allowed, false);
  }
  await writeFile(
    new URL('./runtime-results.json', import.meta.url),
    JSON.stringify({ node: process.version, results }, null, 2) + '\n'
  );
  console.log(JSON.stringify(results, null, 2));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
