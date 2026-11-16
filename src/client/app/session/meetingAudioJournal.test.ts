import { expect, it, vi } from 'vitest';
import {
  MeetingAudioJournal,
  type MeetingAudioStore,
  type PendingMeetingAudio
} from '../../../../packages/plugins/src/builtin/meeting/client/audioJournal';

function setup() {
  const rows = new Map<string, PendingMeetingAudio>();
  const store: MeetingAudioStore = {
    list: async (scope) =>
      [...rows.values()].filter((row) => row.scope === scope).map((row) => ({ ...row })),
    put: vi.fn(async (row) => {
      rows.set(row.key, { ...row });
    }),
    remove: vi.fn(async (key) => {
      rows.delete(key);
    })
  };
  const ports = {
    upload: vi.fn(async () => 'backend-attachment'),
    bind: vi.fn(async (_row: PendingMeetingAudio) => {})
  };
  const owner = new MeetingAudioJournal('account/session', store, ports);
  return { rows, store, ports, owner };
}
const checkpoint = (complete: boolean, sequence = 0) => ({
  sequence,
  startMs: 0,
  endMs: 1000,
  complete,
  blob: new Blob(['audio'])
});

it('keeps active checkpoints local and recovers incomplete audio after recreation', async () => {
  const { owner, store, ports } = setup();
  await owner.checkpoint('backend-capture', 2000, checkpoint(false));
  await owner.drain();
  expect(ports.upload).not.toHaveBeenCalled();
  const restored = new MeetingAudioJournal('account/session', store, ports);
  await restored.drain(true);
  expect(ports.upload).toHaveBeenCalledWith(
    expect.any(Blob),
    expect.objectContaining({ captureId: 'backend-capture' })
  );
  expect(ports.bind).toHaveBeenCalledWith(
    expect.objectContaining({
      captureId: 'backend-capture',
      startMs: 2000,
      endMs: 3000,
      complete: false
    })
  );
  expect(await restored.pending()).toEqual([]);
  expect(await new MeetingAudioJournal('other-account/session', store, ports).pending()).toEqual(
    []
  );
});

it('reuses the uploaded attachment receipt after a binding failure and a page reload', async () => {
  const { owner, store, ports } = setup();
  await owner.checkpoint('backend-capture', 0, checkpoint(true));
  ports.bind.mockRejectedValueOnce(new Error('offline'));
  await expect(owner.drain()).rejects.toThrow('offline');
  expect(ports.upload).toHaveBeenCalledOnce();
  const restored = new MeetingAudioJournal('account/session', store, ports);
  await restored.drain();
  expect(ports.upload).toHaveBeenCalledOnce();
  expect(ports.bind).toHaveBeenCalledTimes(2);
  expect(await restored.pending()).toEqual([]);
});

it('drains a final segment arriving while an earlier upload is in flight', async () => {
  const { owner, ports } = setup();
  let release!: (id: string) => void;
  ports.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  await owner.checkpoint('backend-capture', 0, checkpoint(true));
  const first = owner.drain();
  await vi.waitFor(() => expect(ports.upload).toHaveBeenCalledOnce());
  await owner.checkpoint('backend-capture', 1000, checkpoint(true, 1));
  const final = owner.drain(true);
  release('first-attachment');
  await Promise.all([first, final]);
  expect(ports.bind).toHaveBeenCalledTimes(2);
  expect(await owner.pending()).toEqual([]);
});

it('retains bytes in memory when local persistence fails and still permits server recovery', async () => {
  const { owner, store, ports } = setup();
  vi.mocked(store.put).mockRejectedValue(new Error('quota'));
  await expect(owner.checkpoint('backend-capture', 0, checkpoint(false))).rejects.toThrow('quota');
  expect((await owner.pending())[0]?.blob.size).toBe(5);
  await owner.drain(true);
  expect(ports.bind).toHaveBeenCalledOnce();
  expect(await owner.pending()).toEqual([]);
});

it('counts pending keys without reading audio payloads and does not double-count a failed overwrite', async () => {
  const { owner, store, rows } = setup();
  store.keys = async (scope) =>
    [...rows.values()].filter((row) => row.scope === scope).map((row) => row.key);
  const read = vi.spyOn(store, 'list');
  await owner.checkpoint('backend-capture', 0, checkpoint(false));
  expect(await owner.pendingCount()).toBe(1);
  vi.mocked(store.put).mockRejectedValue(new Error('quota'));
  await expect(owner.checkpoint('backend-capture', 0, checkpoint(true))).rejects.toThrow('quota');
  expect(await owner.pendingCount()).toBe(1);
  await expect(owner.checkpoint('backend-capture', 0, checkpoint(false, 1))).rejects.toThrow(
    'quota'
  );
  expect(await owner.pendingCount()).toBe(2);
  expect(read).not.toHaveBeenCalled();
});

it('recovers queued audio in numeric segment order without loading the next payload during upload', async () => {
  const { owner, store, rows, ports } = setup();
  store.keys = async () => [...rows.keys()];
  store.get = vi.fn(async (key) => rows.get(key));
  const list = vi.spyOn(store, 'list');
  for (const sequence of [10, 2, 1])
    await owner.checkpoint('backend-capture', 0, checkpoint(true, sequence));
  let release!: (id: string) => void;
  ports.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  const work = owner.drain();
  await vi.waitFor(() => expect(ports.upload).toHaveBeenCalledOnce());
  expect(store.get).toHaveBeenCalledTimes(1);
  release('first-attachment');
  await work;
  expect(ports.bind.mock.calls.map(([row]) => (row as PendingMeetingAudio).sequence)).toEqual([
    1, 2, 10
  ]);
  expect(list).not.toHaveBeenCalled();
});

it('quarantines a permanent binding refusal and continues with the next audio segment', async () => {
  const { owner, ports } = setup();
  await owner.checkpoint('backend-capture', 0, checkpoint(true));
  await owner.checkpoint('backend-capture', 1000, checkpoint(true, 1));
  ports.bind.mockRejectedValueOnce(Object.assign(new Error('closed capture'), { status: 409 }));
  await owner.drain();
  expect(ports.bind).toHaveBeenCalledTimes(2);
  const pending = await owner.pending();
  expect(pending).toHaveLength(1);
  expect(pending[0]?.blockedReason).toBeTruthy();
  await owner.drain();
  expect(ports.bind).toHaveBeenCalledTimes(2);
});

it('reads rejection notices without opening audio and only exports a rejected key in its own scope', async () => {
  const { owner, rows, store } = setup();
  await owner.checkpoint('capture', 0, checkpoint(true));
  const [key, row] = [...rows.entries()][0]!;
  row.blockedReason = 'unavailable';
  store.keys = async () => [key];
  store.blocked = async (scope) =>
    scope === owner.scope ? [{ key, blockedReason: 'unavailable' }] : [];
  store.get = vi.fn(async (id) => rows.get(id));
  expect(await owner.status()).toEqual({
    count: 1,
    blocked: [{ key, blockedReason: 'unavailable' }]
  });
  expect(await owner.rejectedAudio('another-session-key')).toBeUndefined();
  expect(store.get).not.toHaveBeenCalled();
  expect((await owner.rejectedAudio(key))?.blob).toBe(row.blob);
  expect(store.get).toHaveBeenCalledExactlyOnceWith(key);
});
