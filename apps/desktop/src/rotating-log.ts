import { open, rename, rm, type FileHandle } from 'node:fs/promises';
import { Writable } from 'node:stream';

/** One writer and bounded files; Writable backpressure also bounds pending bytes. */
export class RotatingLog extends Writable {
  private constructor(
    private readonly filename: string,
    private handle: FileHandle | undefined,
    private bytes: number,
    private readonly maxBytes: number
  ) {
    super({ highWaterMark: 64 * 1024 });
  }

  static async open(filename: string, maxBytes = 5 * 1024 * 1024): Promise<RotatingLog> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('invalid_log_budget');
    await trimOldLog(`${filename}.1`, maxBytes);
    await trimOldLog(filename, maxBytes);
    const handle = await open(filename, 'a', 0o600);
    try {
      return new RotatingLog(filename, handle, (await handle.stat()).size, maxBytes);
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void) {
    void this.append(chunk).then(
      () => done(),
      (error: Error) => done(error)
    );
  }

  private async append(chunk: Buffer): Promise<void> {
    for (let offset = 0; offset < chunk.length;) {
      if (this.bytes >= this.maxBytes) {
        await this.handle?.close();
        this.handle = undefined;
        await rm(`${this.filename}.1`, { force: true });
        await rename(this.filename, `${this.filename}.1`);
        this.handle = await open(this.filename, 'a', 0o600);
        this.bytes = 0;
      }
      const size = Math.min(chunk.length - offset, this.maxBytes - this.bytes);
      await this.handle!.writeFile(chunk.subarray(offset, offset + size));
      this.bytes += size;
      offset += size;
    }
  }

  override _final(done: (error?: Error | null) => void) {
    const handle = this.handle;
    this.handle = undefined;
    void (handle?.close() ?? Promise.resolve()).then(
      () => done(),
      (error: Error) => done(error)
    );
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void) {
    const handle = this.handle;
    this.handle = undefined;
    void (handle?.close() ?? Promise.resolve()).then(
      () => done(error),
      (failure: Error) => done(error ?? failure)
    );
  }
}

async function trimOldLog(filename: string, maxBytes: number): Promise<void> {
  const file = await open(filename, 'r+').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!file) return;
  try {
    const size = (await file.stat()).size;
    if (size <= maxBytes) return;
    const tail = Buffer.alloc(maxBytes);
    let read = 0;
    while (read < tail.length) {
      const { bytesRead } = await file.read(tail, read, tail.length - read, size - maxBytes + read);
      if (!bytesRead) throw new Error('log_tail_read_failed');
      read += bytesRead;
    }
    let written = 0;
    while (written < tail.length) {
      const { bytesWritten } = await file.write(tail, written, tail.length - written, written);
      if (!bytesWritten) throw new Error('log_tail_write_failed');
      written += bytesWritten;
    }
    await file.truncate(maxBytes);
  } finally {
    await file.close();
  }
}
