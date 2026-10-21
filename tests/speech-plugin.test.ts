import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Context } from '@keeco/cordis';
import { SecretsBox } from '@keeco/secrets';
import { SqliteDatabase } from '@keeco/storage/local';
import { newEntityId } from '@keeco/ids';
import type { AsrClientFactory, AsrStreamClient } from '@keeco/asr';
import { createSpeechPlugin } from '@keeco/plugins/builtin/speech';
import { afterEach, expect, it, vi } from 'vitest';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
async function world(dial: AsrClientFactory) {
  const path = await mkdtemp(join(tmpdir(), 'keeco-speech-plugin-'));
  cleanup.push(() => rm(path, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(path, 'isolated.sqlite'));
  cleanup.push(() => db.close());
  const accountId = newEntityId();
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)', []);
  await db.query('INSERT INTO identity_accounts VALUES(?)', [accountId]);
  const box = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
  const root = new Context();
  root.provide('sqliteDatabase', db);
  const options = {
    dial,
    secrets: {
      seal: async (value: string, aad: Uint8Array) => box.encrypt(value, aad),
      unseal: async (value: string, aad: Uint8Array) => box.decrypt(value, aad)
    }
  };
  const mount = async () => {
    const plugin = root.plugin(createSpeechPlugin(options));
    await plugin;
    cleanup.push(() => plugin.dispose());
    return plugin;
  };
  const plugin = await mount();
  await root.speech.updatePreference(accountId, accountId, {
    mode: 'stream',
    provider: 'aliyun_dashscope',
    providerConfig: { apiKey: 'isolated-protocol-key' }
  });
  return { root, plugin, accountId, mount };
}
function client(): AsrStreamClient {
  return {
    sendAudio: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
    events: async function* () {
      yield { kind: 'ended' as const };
    },
    close: vi.fn(async () => {})
  };
}
it('unloads active streams and refuses old bindings while retaining encrypted preferences', async () => {
  const upstream = client();
  const w = await world(async () => upstream);
  const service = w.root.speech;
  const stream = await service.openStream(w.accountId, w.accountId);
  await stream.client.sendAudio(Buffer.from([1, 2]));
  await w.plugin.dispose();
  expect(upstream.close).toHaveBeenCalledTimes(1);
  expect(w.root.speech).toBeUndefined();
  await expect(service.openStream(w.accountId, w.accountId)).rejects.toMatchObject({
    code: 'asr_unavailable'
  });
  await stream.client.close();
  expect(upstream.close).toHaveBeenCalledTimes(1);
  await w.mount();
  expect((await w.root.speech.getPreferenceView(w.accountId, w.accountId)).configured).toBe(true);
});
it('waits for a stream opening during unload to close before reporting disposal complete', async () => {
  let connect!: (value: AsrStreamClient) => void;
  const dial = vi.fn(
    () =>
      new Promise<AsrStreamClient>((resolve) => {
        connect = resolve;
      })
  );
  const w = await world(dial);
  const opening = w.root.speech.openStream(w.accountId, w.accountId).catch((error) => error);
  await vi.waitFor(() => expect(dial).toHaveBeenCalledTimes(1));
  let disposed = false;
  const closing = w.plugin.dispose().then(() => {
    disposed = true;
  });
  let finish!: () => void;
  const upstream = client();
  upstream.close = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  connect(upstream);
  await vi.waitFor(() => expect(upstream.close).toHaveBeenCalledTimes(1));
  expect(disposed).toBe(false);
  finish();
  await closing;
  expect((await opening).code).toBe('asr_unavailable');
  expect(disposed).toBe(true);
});
