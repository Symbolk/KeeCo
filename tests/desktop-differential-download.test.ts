import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request, type RequestOptions, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CancellationToken, HttpExecutor } from 'builder-util-runtime';
import type { BlockMap } from 'builder-util-runtime/out/blockMapApi.js';
import { GenericDifferentialDownloader } from 'electron-updater/out/differentialDownloader/GenericDifferentialDownloader.js';
import { expect, it } from 'vitest';

// Loopback-only executor for the real differential engine; no Electron or installer needed.
class LoopbackExecutor extends HttpExecutor<ReturnType<typeof request>> {
  override createRequest(options: RequestOptions, callback: (response: IncomingMessage) => void) {
    if (options.hostname !== '127.0.0.1') throw new Error('isolated_http_only');
    return request(options, callback);
  }
}

it('downloads only a changed block over HTTP Range and verifies the reconstructed SHA-512', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-differential-'));
  const block = 16 * 1024;
  const oldBlocks = [Buffer.alloc(block, 1), Buffer.alloc(block, 2), Buffer.alloc(block, 3)];
  const newBlocks = [oldBlocks[0]!, Buffer.alloc(block, 4), oldBlocks[2]!];
  const bytes = Buffer.concat(newBlocks);
  const map = (blocks: Buffer[]): BlockMap => ({
    version: '2',
    files: [
      {
        name: 'file',
        offset: 0,
        checksums: blocks.map((part) => createHash('sha256').update(part).digest('base64')),
        sizes: blocks.map((part) => part.length)
      }
    ]
  });
  const ranges: string[] = [];
  let transferred = 0;
  let corrupt = false;
  const server = createServer((req, res) => {
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    if (!range) {
      res.writeHead(400).end();
      return;
    }
    ranges.push(req.headers.range!);
    const start = Number(range[1]),
      end = Number(range[2]);
    const slice = Buffer.from(bytes.subarray(start, end + 1));
    if (corrupt) slice[0] = 99;
    transferred += slice.length;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
      'Content-Length': slice.length,
      'Accept-Ranges': 'bytes'
    });
    res.end(slice);
  });
  try {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing_test_port');
    await writeFile(join(root, 'old.bin'), Buffer.concat(oldBlocks));
    const download = (name: string) =>
      new GenericDifferentialDownloader(
        { size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') },
        new LoopbackExecutor(),
        {
          oldFile: join(root, 'old.bin'),
          newFile: join(root, name),
          newUrl: new URL(`http://127.0.0.1:${address.port}/new.bin`),
          requestHeaders: null,
          logger: { info() {}, warn() {}, error() {} },
          isUseMultipleRangeRequest: false,
          cancellationToken: new CancellationToken()
        }
      );
    await download('new.bin').download(map(oldBlocks), map(newBlocks));
    expect(await readFile(join(root, 'new.bin'))).toEqual(bytes);
    expect(ranges).toEqual([`bytes=${block}-${2 * block - 1}`]);
    expect(transferred).toBe(block);
    expect(transferred).toBeLessThan(bytes.length);
    corrupt = true;
    await expect(
      download('corrupt.bin').download(map(oldBlocks), map(newBlocks))
    ).rejects.toThrow();
    expect(await readFile(join(root, 'old.bin'))).toEqual(Buffer.concat(oldBlocks));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});
