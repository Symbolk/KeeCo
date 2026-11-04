import type { MeetingAudioSegment } from '@keeco/contracts';

export interface PendingMeetingAudio extends Omit<MeetingAudioSegment, 'attachmentId'> {
  key: string;
  scope: string;
  blob: Blob;
  attachmentId?: string;
  blockedReason?: string;
}
export interface MeetingAudioStore {
  list(scope: string): Promise<PendingMeetingAudio[]>;
  keys?(scope: string): Promise<string[]>;
  get?(key: string): Promise<PendingMeetingAudio | undefined>;
  put(value: PendingMeetingAudio): Promise<void>;
  remove(key: string): Promise<void>;
}

type StoredAudioBytes = Omit<PendingMeetingAudio, 'blob'> & {
  encoding: 'bytes-v1';
  bytes: ArrayBuffer;
  mimeType: string;
};

function restoreAudio(value: PendingMeetingAudio | StoredAudioBytes): PendingMeetingAudio {
  if ('encoding' in value) {
    if (value.encoding !== 'bytes-v1' || !(value.bytes instanceof ArrayBuffer))
      throw new Error('录音恢复数据格式无法读取，请保留本机数据。');
    const { encoding: _encoding, bytes, mimeType, ...metadata } = value;
    return { ...metadata, blob: new Blob([bytes], { type: mimeType }) };
  }
  // Existing recovery checkpoints remain readable without rewriting or deleting them.
  if (!(value.blob instanceof Blob)) throw new Error('录音恢复数据格式无法读取，请保留本机数据。');
  return value;
}

/** No IDs are allocated here. Keys combine trusted capture IDs with transport positions. */
export async function openMeetingAudioStore(): Promise<MeetingAudioStore> {
  if (typeof indexedDB === 'undefined')
    throw new Error('本机不支持录音恢复存储，请使用桌面客户端或更新浏览器。');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('keeco-meeting-audio', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('segments', { keyPath: 'key' });
      store.createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭其他 KeeCo 页面后重试录音。'));
  });
  db.onversionchange = () => db.close();
  function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('segments', mode);
      const request = action(transaction.objectStore('segments'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () =>
        reject(transaction.error ?? request.error ?? new Error('录音存储事务中断'));
      transaction.onerror = () => reject(transaction.error ?? request.error);
    });
  }
  return {
    keys: async (scope) =>
      (await run('readonly', (store) => store.index('scope').getAllKeys(scope))).map(String),
    get: async (key) => {
      const value = await run<PendingMeetingAudio | StoredAudioBytes | undefined>(
        'readonly',
        (store) => store.get(key)
      );
      return value ? restoreAudio(value) : undefined;
    },
    list: async (scope) =>
      (
        await run<Array<PendingMeetingAudio | StoredAudioBytes>>('readonly', (store) =>
          store.index('scope').getAll(scope)
        )
      ).map(restoreAudio),
    put: async (value) => {
      const { blob, ...metadata } = value;
      // Persist bytes rather than disk-backed Blob handles. Some desktop runtimes
      // retain read Blob files after row deletion, growing with completed segments.
      const stored: StoredAudioBytes = {
        ...metadata,
        encoding: 'bytes-v1',
        bytes: await blob.arrayBuffer(),
        mimeType: blob.type
      };
      await run('readwrite', (store) => store.put(stored));
    },
    remove: async (key) => {
      await run('readwrite', (store) => store.delete(key));
    }
  };
}

/** Browser lock prevents a second tab from recovering an actively written segment. */
export async function lockMeetingAudio(scope: string): Promise<() => void> {
  if (!navigator.locks)
    throw new Error('当前浏览器不支持可靠会议录音，请使用桌面客户端或更新浏览器。');
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(`keeco-meeting-audio:${scope}`, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(new Error('此会议正在另一个窗口录音或恢复。'));
          return;
        }
        await new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}

/** A checkpoint is removed only after upload and the meeting binding both succeed. */
export class MeetingAudioJournal {
  private memory = new Map<string, PendingMeetingAudio>();
  private draining: Promise<void> | undefined;
  constructor(
    readonly scope: string,
    private readonly store: MeetingAudioStore,
    private readonly ports: {
      upload(blob: Blob, source: Pick<PendingMeetingAudio, 'captureId'>): Promise<string>;
      bind(value: PendingMeetingAudio & { attachmentId: string }): Promise<void>;
    }
  ) {}

  async checkpoint(
    captureId: string,
    offset: number,
    value: { sequence: number; startMs: number; endMs: number; complete: boolean; blob: Blob }
  ) {
    const row: PendingMeetingAudio = {
      ...value,
      captureId,
      scope: this.scope,
      key: JSON.stringify([this.scope, captureId, value.sequence]),
      startMs: offset + value.startMs,
      endMs: offset + value.endMs
    };
    this.memory.set(row.key, row);
    await this.store.put(row);
    if (this.memory.get(row.key) === row) this.memory.delete(row.key);
  }

  async pending() {
    const stored = await this.store.list(this.scope).catch((cause) => {
      if (!this.memory.size) throw cause;
      return [];
    });
    const entries = new Map(stored.map((row) => [row.key, row]));
    for (const [key, value] of this.memory) entries.set(key, value);
    return [...entries.values()].sort((a, b) => a.startMs - b.startMs || a.sequence - b.sequence);
  }

  async pendingCount() {
    if (!this.store.keys) return (await this.pending()).length;
    const keys = await this.store.keys(this.scope).catch((cause) => {
      if (!this.memory.size) throw cause;
      return [];
    });
    return new Set([...keys, ...this.memory.keys()]).size;
  }

  drain(recover = false): Promise<void> {
    if (this.draining) return this.draining.then(() => this.drain(recover));
    const work = this.send(recover).finally(() => {
      if (this.draining === work) this.draining = undefined;
    });
    this.draining = work;
    return work;
  }

  private async send(recover: boolean) {
    for await (const row of this.queued()) {
      if (row.blockedReason) continue;
      if (!recover && !row.complete) continue;
      try {
        if (!row.attachmentId) {
          row.attachmentId = await this.ports.upload(row.blob, { captureId: row.captureId });
          // Keep receipt in memory too if the durable store itself is unavailable.
          this.memory.set(row.key, row);
          await this.store.put(row).catch(() => {
            /* Keep the receipt in memory; still try the authoritative binding. */
          });
        }
        await this.ports.bind({ ...row, attachmentId: row.attachmentId });
        await this.store.remove(row.key);
        this.memory.delete(row.key);
      } catch (cause) {
        if (![400, 403, 404, 409].includes(Number((cause as { status?: number })?.status)))
          throw cause;
        row.blockedReason = cause instanceof Error ? cause.message : '录音片段未保存';
        this.memory.set(row.key, row);
        await this.store.put(row);
      }
    }
  }

  async discard(key: string) {
    const row = (await this.pending()).find((item) => item.key === key);
    if (!row?.blockedReason) throw new Error('只能丢弃已拒绝保存的录音片段');
    await this.store.remove(key);
    this.memory.delete(key);
  }

  private async *queued(): AsyncGenerator<PendingMeetingAudio> {
    if (!this.store.keys || !this.store.get) {
      yield* await this.pending();
      return;
    }
    const stored = await this.store.keys(this.scope).catch((cause) => {
      if (!this.memory.size) throw cause;
      return [];
    });
    // Transport keys use the trusted monotonic capture UUID and numeric segment
    // position. Sort metadata only, then read one payload at a time on recovery.
    const keys = [...new Set([...stored, ...this.memory.keys()])]
      .map((key) => {
        const parsed: unknown = JSON.parse(key);
        if (
          !Array.isArray(parsed) ||
          parsed[0] !== this.scope ||
          typeof parsed[1] !== 'string' ||
          !Number.isInteger(parsed[2])
        )
          throw new Error('录音恢复索引无法读取，请保留本机数据。');
        return { key, captureId: parsed[1], sequence: parsed[2] as number };
      })
      .sort((a, b) => a.captureId.localeCompare(b.captureId) || a.sequence - b.sequence);
    for (const { key } of keys) {
      const row = this.memory.get(key) ?? (await this.store.get(key));
      if (row) {
        if (row.scope !== this.scope) throw new Error('录音恢复范围不一致，请保留本机数据。');
        yield row;
      }
    }
  }
}
