#!/usr/bin/env node
/* global indexedDB, Blob, navigator */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { electronBinary } from '../lib/electron-binary.mjs';
import { build } from 'esbuild';
import { _electron } from 'playwright';
import { newEntityId } from '@keeco/ids';

const root = await mkdtemp(join(tmpdir(), 'keeco-meeting-audio-storage-'));
const evidence = resolve('.local/meeting-audio-storage');
const report = { isolated: true, passed: false, cleaned: false, result: null };
let app;
let server;
try {
  const bundled = await build({
    entryPoints: ['packages/plugins/src/builtin/meeting/client/audioJournal.ts'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false
  });
  server = createServer((request, response) => {
    response.setHeader(
      'content-type',
      request.url === '/journal.js' ? 'text/javascript' : 'text/html'
    );
    response.end(
      request.url === '/journal.js'
        ? bundled.outputFiles[0].text
        : '<!doctype html><title>Meeting audio storage acceptance</title>'
    );
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const entry = join(root, 'main.cjs');
  await writeFile(
    entry,
    `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}}).loadURL(${JSON.stringify(origin)});});`
  );
  app = await _electron.launch({
    executablePath: electronBinary(),
    args: [entry, `--user-data-dir=${join(root, 'browser')}`],
    env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' }
  });
  let page = await app.firstWindow();
  report.runtime = await app.evaluate(() => ({
    electron: process.versions.electron,
    chromium: process.versions.chrome
  }));
  await page.waitForURL(`${origin}/`);
  const identities = {
    scope: JSON.stringify([newEntityId(), newEntityId()]),
    captureId: newEntityId(),
    attachmentIds: Array.from({ length: 40 }, () => newEntityId())
  };
  const result = await page.evaluate(async ({ scope, captureId, attachmentIds }) => {
    const { openMeetingAudioStore, MeetingAudioJournal } = await import('/journal.js');
    const check = (condition, message) => {
      if (!condition) throw new Error(message);
    };
    // Deterministic high-entropy fixture: repeated fill bytes hide storage growth
    // because the browser can compress them unlike already encoded audio.
    const bytes = (n) => {
      const result = new Uint8Array(750000);
      let state = n + 1;
      for (let i = 0; i < result.length; i++) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        result[i] = state & 255;
      }
      return result;
    };
    const checkpoint = (n, complete = true) => ({
      sequence: n,
      startMs: n * 60000,
      endMs: n * 60000 + 1000,
      complete,
      blob: new Blob([bytes(n)], { type: 'audio/webm' })
    });
    const verify = async (blob, n) => {
      const actual = new Uint8Array(await blob.arrayBuffer());
      const expected = bytes(n);
      check(
        actual.length === expected.length &&
          actual.every((value, index) => value === expected[index]),
        'recovered bytes changed'
      );
      check(blob.type === 'audio/webm', 'recording content type changed');
    };
    // Seed the previous on-disk representation, including an uploaded receipt.
    await new Promise((done, reject) => {
      const open = indexedDB.open('keeco-meeting-audio', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('segments', { keyPath: 'key' }).createIndex('scope', 'scope');
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('segments', 'readwrite');
        tx.objectStore('segments').put({
          key: JSON.stringify([scope, captureId, 98]),
          scope,
          captureId,
          sequence: 98,
          startMs: 0,
          endMs: 1000,
          complete: false,
          encoding: 'bytes-v1',
          mimeType: 'audio/webm',
          bytes: bytes(98).buffer,
          blockedReason: 'legacy refusal'
        });
        tx.objectStore('segments').put({
          ...checkpoint(99, false),
          key: JSON.stringify([scope, captureId, 99]),
          scope,
          captureId,
          attachmentId: attachmentIds[0]
        });
        tx.oncomplete = () => {
          db.close();
          done();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
    const store = await openMeetingAudioStore();
    const legacy = await store.list(scope);
    await verify(legacy.find((row) => row.sequence === 99).blob, 99);
    await verify(legacy.find((row) => row.sequence === 98).blob, 98);
    let uploads = 0;
    let bound = 0;
    let expected = 0;
    let failBind = false;
    const ports = {
      upload: async (blob) => {
        await verify(blob, expected);
        return attachmentIds[++uploads];
      },
      bind: async (row) => {
        if (failBind) {
          failBind = false;
          throw new Error('isolated binding failure');
        }
        if (row.sequence === 99)
          check(row.attachmentId === attachmentIds[0] && !row.complete, 'legacy receipt lost');
        bound++;
      }
    };
    const owner = new MeetingAudioJournal(scope, store, ports);
    const legacyStatus = await owner.status();
    check(
      legacyStatus.count === 2 && legacyStatus.blocked.length === 1,
      'legacy rejection missing'
    );
    const rejectedKey = legacyStatus.blocked[0].key;
    await verify((await owner.rejectedAudio(rejectedKey)).blob, 98);
    await owner.discard(rejectedKey);
    await owner.drain(true);
    check(uploads === 0 && bound === 1, 'legacy audio uploaded twice');
    const initialStorage = await navigator.storage.estimate();
    for (let n = 0; n < 12; n++) {
      expected = n;
      await owner.checkpoint(captureId, 0, checkpoint(n));
      check((await owner.pendingCount()) === 1, 'pending count changed');
      await owner.drain();
      check((await owner.pendingCount()) === 0, 'completed checkpoint retained');
    }
    const afterTwelve = await navigator.storage.estimate();
    check(
      afterTwelve.usage - initialStorage.usage < 4500000,
      'completed recordings accumulated in recovery storage'
    );
    expected = 12;
    await owner.checkpoint(captureId, 0, checkpoint(12));
    failBind = true;
    await owner
      .drain()
      .catch((error) => check(error.message === 'isolated binding failure', 'unexpected failure'));
    check(uploads === 13, 'upload attempt missing');
    const restored = new MeetingAudioJournal(scope, await openMeetingAudioStore(), ports);
    await restored.drain();
    check(
      uploads === 13 && (await restored.pendingCount()) === 0,
      'receipt retry duplicated upload'
    );
    const partial = checkpoint(13, false);
    for (const size of [12500, 250000, partial.blob.size])
      await restored.checkpoint(captureId, 0, {
        ...partial,
        blob: partial.blob.slice(0, size, partial.blob.type)
      });
    check((await restored.status()).blocked.length === 0, 'incomplete audio reported blocked');
    return {
      uploads,
      bound,
      initialStorage,
      afterTwelve,
      pendingBeforeReload: await restored.pendingCount()
    };
  }, identities);
  // Destroy the renderer holding the incomplete checkpoint; only the shared disk profile survives.
  const replacement = app.waitForEvent('window');
  await app.evaluate(async ({ BrowserWindow }, url) => {
    const old = BrowserWindow.getAllWindows()[0];
    await new Promise((done) => {
      old.webContents.once('render-process-gone', done);
      old.webContents.forcefullyCrashRenderer();
    });
    const next = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true }
    });
    await next.loadURL(url);
    old.destroy();
  }, origin);
  page = await replacement;
  await page.waitForURL(origin + '/');
  const recovered = await page.evaluate(async ({ scope, captureId, attachmentIds }) => {
    const { openMeetingAudioStore, MeetingAudioJournal } = await import('/journal.js');
    let uploads = 0;
    let binding;
    const owner = new MeetingAudioJournal(scope, await openMeetingAudioStore(), {
      upload: async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let state = 14;
        const unchanged = bytes.every((value) => {
          state ^= state << 13;
          state ^= state >>> 17;
          state ^= state << 5;
          return value === (state & 255);
        });
        if (bytes.length !== 750000 || !unchanged || blob.type !== 'audio/webm')
          throw new Error('reload changed audio');
        uploads++;
        return attachmentIds[15];
      },
      bind: async (row) => {
        binding = { captureId: row.captureId, sequence: row.sequence, complete: row.complete };
      }
    });
    await owner.drain();
    if (uploads) throw new Error('active checkpoint uploaded as complete');
    await owner.drain(true);
    return {
      uploads,
      binding,
      expectedCaptureId: captureId,
      remaining: await owner.pendingCount()
    };
  }, identities);
  assert.equal(recovered.uploads, 1);
  assert.deepEqual(recovered.binding, {
    captureId: identities.captureId,
    sequence: 13,
    complete: false
  });
  assert.equal(recovered.remaining, 0);
  const repeatedCheckpoints = await page.evaluate(async ({ scope, captureId, attachmentIds }) => {
    const { openMeetingAudioStore, MeetingAudioJournal } = await import('/journal.js');
    const store = await openMeetingAudioStore();
    let expected;
    let uploads = 0;
    const owner = new MeetingAudioJournal(scope, store, {
      upload: async (blob) => {
        const actual = new Uint8Array(await blob.arrayBuffer());
        if (actual.length !== expected.length || !actual.every((v, i) => v === expected[i]))
          throw new Error('repeated checkpoints changed bytes');
        return attachmentIds[16 + uploads++];
      },
      bind: async () => {}
    });
    const initial = await navigator.storage.estimate();
    const samples = [];
    for (let segment = 0; segment < 24; segment++) {
      expected = new Uint8Array(750000);
      let state = segment + 101;
      for (let i = 0; i < expected.length; i++) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        expected[i] = state & 255;
      }
      // Accelerate the same sixty incremental persistence writes as a minute
      // of capture. This exercises storage churn, not wall-clock media capture.
      for (let second = 1; second <= 60; second++) {
        await owner.checkpoint(captureId, 0, {
          sequence: 100 + segment,
          startMs: segment * 60000,
          endMs: segment * 60000 + second * 1000,
          complete: second === 60,
          blob: new Blob([expected.subarray(0, second * 12500)], { type: 'audio/webm' })
        });
        if ((await owner.pendingCount()) !== 1) throw new Error('checkpoint count changed');
      }
      await owner.drain();
      if ((await owner.pendingCount()) !== 0) throw new Error('completed checkpoint retained');
      samples.push((await navigator.storage.estimate()).usage);
    }
    // Chromium accounts SSTable compaction asynchronously after a burst of accelerated writes.
    // Retain the same storage ceiling and wait briefly for the browser's idle maintenance.
    let final = await navigator.storage.estimate();
    for (let i = 0; final.usage - initial.usage >= 8 * 1024 * 1024 && i < 10; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      final = await navigator.storage.estimate();
    }
    return {
      mode: 'accelerated-storage-writes',
      segments: 24,
      checkpointsPerSegment: 60,
      inputBytes: 24 * 750000,
      initial,
      samples,
      uploads,
      final
    };
  }, identities);
  report.result = { ...result, recovered, repeatedCheckpoints };
  assert.equal(repeatedCheckpoints.uploads, 24);
  assert.ok(
    repeatedCheckpoints.final.usage - repeatedCheckpoints.initial.usage < 8 * 1024 * 1024,
    'incremental checkpoints accumulated completed recordings'
  );
  assert.ok(
    Math.max(...repeatedCheckpoints.samples) - repeatedCheckpoints.initial.usage < 16 * 1024 * 1024,
    'incremental checkpoint storage exceeded the acceptance ceiling'
  );
  report.passed = true;
} catch (error) {
  report.failure = error.message;
  process.exitCode = 1;
} finally {
  await app?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report));
