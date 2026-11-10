import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { nativeBytes } from './helpers/mobile-artifact-native.js';

async function* content(bytes: Uint8Array) {
  yield bytes;
}
async function published(native: ReturnType<typeof nativeBytes>, bytes: Uint8Array) {
  const id = newEntityId();
  const result = await native.store.putStaging(id, content(bytes));
  return native.store.commit(id, result.digestHex);
}

describe('native artifact byte adapter', () => {
  it('round-trips chunked bytes under the shared generation key and pages reconciliation', async () => {
    const native = nativeBytes();
    const bytes = Uint8Array.from({ length: 180000 }, (_, index) => index % 251);
    const key = await published(native, bytes);
    expect(native.calls.filter((call) => call.operation === 'append')).toHaveLength(3);
    expect(await native.store.blobInfo(key)).toEqual({ sizeBytes: bytes.length });
    const result: Uint8Array[] = [];
    for await (const chunk of await native.store.openRead(key)) result.push(chunk);
    expect(Buffer.concat(result)).toEqual(Buffer.from(bytes));
    expect(native.reads.size).toBe(0);
    for (let index = 0; index < 201; index++) native.staging.set(newEntityId(), Buffer.alloc(0));
    expect(await native.store.listStaging()).toEqual([...native.staging.keys()].sort());
    expect(await native.store.listBlobs()).toEqual([key]);
    await native.store.deleteBlob(key);
    expect(await native.store.blobInfo(key)).toBeNull();
    await native.store.close();
    await expect(native.store.listBlobs()).rejects.toThrow('files_closed');
  });

  it('does not promote mismatched bytes or retain a failed upload', async () => {
    const native = nativeBytes();
    native.faults.corrupt = true;
    await expect(
      native.store.putStaging(newEntityId(), content(new Uint8Array([1, 2])))
    ).rejects.toThrow('files_integrity_mismatch');
    expect(native.staging.size).toBe(0);
    expect(native.calls.some((call) => call.operation === 'commit')).toBe(false);
    await native.store.close();
  });

  it('releases byte handles on cancellation and early iterator exit', async () => {
    const native = nativeBytes();
    const key = await published(native, new Uint8Array(100000));
    const controller = new AbortController();
    const reader = await native.store.openByteRead(key, { signal: controller.signal });
    expect((await reader.next()).done).toBe(false);
    controller.abort();
    expect(await reader.next()).toEqual({ done: true, value: undefined });
    await reader.close();
    await reader.close();
    expect(native.reads.size).toBe(0);
    expect(native.calls.filter((call) => call.operation === 'read-close')).toHaveLength(1);
    for await (const _chunk of await native.store.openRead(key)) break;
    expect(native.reads.size).toBe(0);
    const opens = native.calls.filter((call) => call.operation === 'read-open').length;
    await expect(native.store.openByteRead(key, { signal: controller.signal })).rejects.toThrow();
    expect(native.calls.filter((call) => call.operation === 'read-open')).toHaveLength(opens);
    await native.store.close();
  });

  it('surfaces truncated reads and failed confirmed release', async () => {
    const native = nativeBytes();
    const key = await published(native, new Uint8Array([1, 2, 3]));
    const truncated = await native.store.openByteRead(key);
    native.faults.truncate = true;
    await expect(truncated.next()).rejects.toThrow('files_read_truncated');
    expect(native.reads.size).toBe(0);
    native.faults.truncate = false;
    const reader = await native.store.openByteRead(key);
    native.faults.close = true;
    await expect(reader.close()).rejects.toThrow('files_release_failed');
    await expect(reader.next()).rejects.toThrow('files_release_failed');
    await expect(native.store.close()).rejects.toThrow('files_close_failed');
    expect(native.reads.size).toBe(0);
  });

  it('rejects paths and nonprogressing cursors before further native operations', async () => {
    const native = nativeBytes();
    await expect(native.store.putStaging('../../other', content(new Uint8Array()))).rejects.toThrow(
      'files_invalid_staging_id'
    );
    await expect(native.store.openRead('objects/../private')).rejects.toThrow(
      'files_invalid_blob_key'
    );
    expect(native.calls).toHaveLength(0);
    native.staging.set(newEntityId(), Buffer.alloc(0));
    native.faults.cursor = true;
    await expect(native.store.listStaging()).rejects.toThrow('files_invalid_cursor');
    await native.store.close();
  });
});
