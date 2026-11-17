import type { MeetingAudioSegment } from '@keeco/contracts';

export interface PendingMeetingAudio extends Omit<MeetingAudioSegment, 'attachmentId'> {
  key: string;
  scope: string;
  blob: Blob;
  attachmentId?: string;
  blockedReason?: string;
}
export type BlockedAudio = { key: string; blockedReason: string };
export interface MeetingAudioStore {
  list(scope: string): Promise<PendingMeetingAudio[]>;
  keys?(scope: string): Promise<string[]>;
  blocked?(scope: string): Promise<BlockedAudio[]>;
  get?(key: string): Promise<PendingMeetingAudio | undefined>;
  put(value: PendingMeetingAudio, appendFrom?: number): Promise<void>;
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

type ChunkedAudio = Omit<PendingMeetingAudio, 'blob'> & {
  encoding: 'chunks-v2';
  size: number;
  mimeType: string;
};

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Each durable prefix and its segment metadata commit in one transaction. */
export async function openMeetingAudioStore(): Promise<MeetingAudioStore> {
  if (typeof indexedDB === 'undefined')
    throw new Error('本机不支持录音恢复存储，请使用桌面客户端或更新浏览器。');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('keeco-meeting-audio', 2);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const segments =
        event.oldVersion === 0
          ? db.createObjectStore('segments', { keyPath: 'key' })
          : request.transaction!.objectStore('segments');
      if (event.oldVersion === 0) segments.createIndex('scope', 'scope');
      segments.createIndex('blocked', ['scope', 'blockedReason']);
      db.createObjectStore('chunks');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭其他 KeeCo 页面后重试录音。'));
  });
  db.onversionchange = () => db.close();

  async function transaction<T>(
    mode: IDBTransactionMode,
    action: (segments: IDBObjectStore, chunks: IDBObjectStore) => Promise<T>
  ): Promise<T> {
    const tx = db.transaction(['segments', 'chunks'], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('录音存储事务中断'));
    });
    const work = action(tx.objectStore('segments'), tx.objectStore('chunks')).catch((error) => {
      try {
        tx.abort();
      } catch {
        /* The request may already have aborted the transaction. */
      }
      throw error;
    });
    const [result] = await Promise.all([work, done]);
    return result;
  }
  const partsOf = (key: string) => IDBKeyRange.bound([key, 0], [key, Infinity]);
  const keys = (scope: string) =>
    transaction('readonly', async (segments) =>
      (await requestValue(segments.index('scope').getAllKeys(scope))).map(String)
    );
  const get = (key: string) =>
    transaction('readonly', async (segments, chunks) => {
      const row: ChunkedAudio | StoredAudioBytes | PendingMeetingAudio | undefined =
        await requestValue(segments.get(key));
      if (!row) return undefined;
      if (!('encoding' in row) || row.encoding !== 'chunks-v2') return restoreAudio(row);
      const { encoding: _encoding, size, mimeType, ...metadata } = row;
      const parts: ArrayBuffer[] = await requestValue(chunks.getAll(partsOf(key)));
      const blob = new Blob(parts, { type: mimeType });
      if (blob.size !== size) throw new Error('录音恢复数据不完整，请保留本机数据。');
      return { ...metadata, blob };
    });
  return {
    keys,
    get,
    blocked: (scope) =>
      transaction(
        'readonly',
        (segments) =>
          new Promise<BlockedAudio[]>((resolve, reject) => {
            const result: BlockedAudio[] = [];
            const cursor = segments
              .index('blocked')
              .openKeyCursor(IDBKeyRange.bound([scope], [scope, []]));
            cursor.onerror = () => reject(cursor.error);
            cursor.onsuccess = () => {
              const entry = cursor.result;
              if (!entry) return resolve(result);
              const [, blockedReason] = entry.key as [string, string];
              result.push({ key: String(entry.primaryKey), blockedReason });
              entry.continue();
            };
          })
      ),
    list: async (scope) => {
      const values: PendingMeetingAudio[] = [];
      for (const key of await keys(scope)) {
        const row = await get(key);
        if (row) values.push(row);
      }
      return values;
    },
    put: async (value, appendFrom) => {
      const { blob, ...metadata } = value;
      // A binding receipt or rejection changes metadata only when its bytes are already durable.
      // A failed checkpoint may exist only in memory, in which case persist the complete payload.
      if (appendFrom === undefined && (value.attachmentId || value.blockedReason)) {
        const updated = await transaction('readwrite', async (segments) => {
          const stored = (await requestValue(segments.get(value.key))) as
            ChunkedAudio | StoredAudioBytes | undefined;
          if (
            stored?.encoding !== 'chunks-v2' ||
            stored.size !== blob.size ||
            stored.endMs !== value.endMs
          )
            return false;
          await requestValue(segments.put({ ...stored, ...metadata }));
          return true;
        });
        if (updated) return;
      }
      const offset = appendFrom ?? 0;
      const bytes = await blob.slice(offset).arrayBuffer();
      const header: ChunkedAudio = {
        ...metadata,
        encoding: 'chunks-v2',
        size: blob.size,
        mimeType: blob.type
      };
      await transaction('readwrite', async (segments, chunks) => {
        if (offset > 0) {
          const previous: ChunkedAudio | undefined = await requestValue(segments.get(value.key));
          if (previous?.encoding !== 'chunks-v2' || previous.size !== offset)
            throw new Error('录音恢复位置已变化，请重试保存。');
        } else {
          await requestValue(chunks.delete(partsOf(value.key)));
        }
        if (bytes.byteLength) await requestValue(chunks.put(bytes, [value.key, offset]));
        await requestValue(segments.put(header));
      });
    },
    remove: (key) =>
      transaction('readwrite', async (segments, chunks) => {
        await requestValue(chunks.delete(partsOf(key)));
        await requestValue(segments.delete(key));
      })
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
  private writtenBytes = new Map<string, number>();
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
    // The recorder serializes cumulative snapshots of each immutable prefix, including
    // its final stop event. Advance the offset only after IndexedDB commits the bytes.
    await this.store.put(row, this.writtenBytes.get(row.key) ?? 0);
    if (row.complete) this.writtenBytes.delete(row.key);
    else this.writtenBytes.set(row.key, row.blob.size);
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

  async status() {
    const count = await this.pendingCount();
    if (!count) return { count, blocked: [] };
    const entries = this.store.blocked
      ? await this.store.blocked(this.scope).catch((cause) => {
          if (!this.memory.size) throw cause;
          return [];
        })
      : (await this.pending()).flatMap((row) =>
          row.blockedReason ? [{ key: row.key, blockedReason: row.blockedReason }] : []
        );
    const blocked = new Map(entries.map((row) => [row.key, row]));
    for (const row of this.memory.values()) {
      if (row.blockedReason)
        blocked.set(row.key, { key: row.key, blockedReason: row.blockedReason });
      else blocked.delete(row.key);
    }
    return { count, blocked: [...blocked.values()] };
  }

  async rejectedAudio(key: string) {
    let row = this.memory.get(key);
    if (!row) {
      if (this.store.blocked && this.store.get) {
        const denied = await this.store.blocked(this.scope);
        if (!denied.some((entry) => entry.key === key)) return;
        row = await this.store.get(key);
      } else {
        row = (await this.pending()).find((item) => item.key === key);
      }
    }
    if (row?.scope === this.scope && row.blockedReason) return row;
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
        this.writtenBytes.delete(row.key);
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
    const row = await this.rejectedAudio(key);
    if (!row?.blockedReason) throw new Error('只能丢弃已拒绝保存的录音片段');
    await this.store.remove(key);
    this.memory.delete(key);
    this.writtenBytes.delete(key);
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
