import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import signing from '../scripts/release/mac-code-sign.cjs';

it.skipIf(process.platform !== 'darwin')(
  'signs real Mach-O code regardless of extension and seals data through its bundle',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-sign-filter-'));
    try {
      const app = join(root, 'KeeCo.app');
      const disguisedCode = join(root, 'program.woff2');
      const staticData = join(root, 'not-code.node');
      await mkdir(app);
      await symlink(process.execPath, disguisedCode);
      await writeFile(staticData, Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52, 0, 0]));
      const ignore = signing.createSigningFilter();
      expect(ignore(disguisedCode)).toBe(false);
      expect(ignore(process.execPath)).toBe(true); // Same executable through an alias.
      expect(ignore(staticData)).toBe(true); // Java magic is not sufficient.
      expect(ignore(app)).toBe(false);
      expect(signing.createSigningFilter(() => true)(app)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
