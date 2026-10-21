import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { desktopAgentInstallation } from '../packages/plugins/src/builtin/external-agents/desktop-connection.js';
import { externalAgentProviderSchema } from '@keeco/contracts';

it.each([
  ['zcode', 'ZCode', '3.15.3'],
  ['workbuddy', 'WorkBuddy', '5.8.3']
] as const)(
  'keeps %s installed but unverified after an application update',
  async (provider, name, version) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-agent-installation-'));
    try {
      expect(await desktopAgentInstallation(provider, root)).toMatchObject({
        installed: false,
        verified: false
      });
      const directory = join(root, `${name}.app/Contents`);
      await mkdir(directory, { recursive: true });
      const plist = (value: string) =>
        `<plist><dict><key>CFBundleShortVersionString</key><string>${value}</string></dict></plist>`;
      await writeFile(join(directory, 'Info.plist'), plist(version));
      expect(await desktopAgentInstallation(provider, root)).toMatchObject({
        installed: true,
        verified: true,
        version
      });
      await writeFile(join(directory, 'Info.plist'), plist('99.0.0'));
      expect(await desktopAgentInstallation(provider, root)).toMatchObject({
        installed: true,
        verified: false,
        version: '99.0.0',
        expected: version
      });
      expect(externalAgentProviderSchema.safeParse(provider).success).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
