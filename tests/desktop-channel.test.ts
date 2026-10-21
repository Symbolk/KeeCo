import { generateKeyPairSync, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
// @ts-expect-error plain-JS release tooling
import { prepareDesktopChannel } from '../scripts/release/desktop-channel.mjs';
import { verifyUpdateFeed } from '../apps/desktop/src/update-feed.js';

it('builds a catalog and signed update feed from verified immutable artifacts; rejects corruption and unfinished acceptance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-channel-'));
  try {
    const name = 'KeeCo-0.1.0-beta.3-win-x64.exe';
    const bytes = Buffer.from('isolated installer fixture');
    await writeFile(join(root, name), bytes);
    await writeFile(join(root, `${name}.blockmap`), 'isolated blockmap fixture');
    await writeFile(
      join(root, 'beta.yml'),
      JSON.stringify({
        version: '0.1.0-beta.3',
        files: [
          {
            url: name,
            size: bytes.length,
            sha512: createHash('sha512').update(bytes).digest('base64')
          }
        ]
      })
    );
    const plan = {
      schemaVersion: 1,
      channel: 'beta',
      version: '0.1.0-beta.3',
      downloadRoot: 'https://example.test/downloads/desktop/',
      targets: [
        {
          platform: 'win32',
          arch: 'x64',
          directory: root,
          acceptance: 'Isolated unit fixture; not installation acceptance',
          updateAccepted: true
        }
      ]
    };
    const keys = generateKeyPairSync('ed25519');
    const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const output = join(root, 'public');
    expect(await prepareDesktopChannel({ plan, output, privateKey })).toEqual({
      downloads: 1,
      signedFeeds: 1
    });
    const catalog = JSON.parse(await readFile(join(output, 'downloads.json'), 'utf8'));
    expect(catalog.downloads[0].sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    const info = verifyUpdateFeed(await readFile(join(output, 'win32-x64.json'), 'utf8'), {
      schemaVersion: 1,
      platform: 'win32',
      arch: 'x64',
      channel: 'beta',
      feedUrl: 'https://example.test/downloads/desktop/channels/beta/win32-x64.json',
      publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    });
    expect(info.files[0]!.url).toBe(`https://example.test/downloads/desktop/v0.1.0-beta.3/${name}`);
    await expect(prepareDesktopChannel({ plan, output, privateKey })).rejects.toThrow();
    plan.targets[0]!.updateAccepted = false;
    await expect(
      prepareDesktopChannel({ plan, output: join(root, 'unaccepted'), privateKey })
    ).rejects.toThrow('acceptance');
    plan.targets[0]!.updateAccepted = true;
    await writeFile(join(root, name), 'corrupted');
    await expect(
      prepareDesktopChannel({ plan, output: join(root, 'corrupted'), privateKey })
    ).rejects.toThrow('hash mismatch');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
