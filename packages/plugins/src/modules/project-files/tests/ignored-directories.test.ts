import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalProjectChanges } from '@keeco/plugins/project-files';

const actor = {
  tenantId: 'tenant-1',
  userId: 'user-1',
  ownerId: 'owner-1',
  deviceId: 'device-1'
};

describe('LocalProjectChanges ignored directories', () => {
  const roots: string[] = [];

  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  it('skips dot-prefixed cache trees while watching authored sources, build/, and .git/index', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-ignore-')));
    roots.push(root);
    for (const dir of [
      'src',
      'apps/desktop/build',
      '.git',
      '.venv/lib',
      '.next/cache',
      '.cache/eslint',
      '.keeco/data',
      '.local/state',
      '.turbo/cache',
      '.pytest_cache/v'
    ])
      await mkdir(join(root, dir), { recursive: true });
    await writeFile(join(root, 'src/index.ts'), 'export const v = 1;\n');
    await writeFile(join(root, 'src/.cache'), 'cache-file-v1\n');
    await writeFile(join(root, 'apps/desktop/build/entitlements.mac.plist'), '<plist>v1</plist>\n');
    await writeFile(join(root, '.git/index'), 'idx1');

    const changes = new LocalProjectChanges({
      access: async () => ({ path: root, revision: 1, validate: async () => {} })
    });
    try {
      await expect
        .poll(async () => (await changes.observe(actor, 'proj-1')).state)
        .toBe('watching');
      await new Promise((r) => setTimeout(r, 400));
      const start = await changes.observe(actor, 'proj-1');

      // Mutations under ignored dot-prefixed cache/env directories must not bump revision.
      await Promise.all([
        writeFile(join(root, '.venv/lib/mod.py'), 'x = 1'),
        writeFile(join(root, '.next/cache/chunk.js'), 'x'),
        writeFile(join(root, '.cache/eslint/cache.json'), '{}'),
        writeFile(join(root, '.keeco/data/tmp.json'), '{}'),
        writeFile(join(root, '.local/state/log.txt'), 'hi'),
        writeFile(join(root, '.turbo/cache/hash'), 'abc'),
        writeFile(join(root, '.pytest_cache/v/cache'), '1')
      ]);
      await new Promise((r) => setTimeout(r, 400));
      const afterIgnored = await changes.observe(actor, 'proj-1');
      expect(afterIgnored.revision).toBe(start.revision);

      // Authored code, tracked build/ paths, and .git/index mutations remain observed.
      await writeFile(join(root, 'src/index.ts'), 'export const v = 2;\n');
      let updated = afterIgnored;
      for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        updated = await changes.observe(actor, 'proj-1');
        if (updated.revision !== afterIgnored.revision) break;
      }
      expect(updated.revision).not.toBe(afterIgnored.revision);

      await writeFile(
        join(root, 'apps/desktop/build/entitlements.mac.plist'),
        '<plist>v2</plist>\n'
      );
      let afterBuild = updated;
      for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        afterBuild = await changes.observe(actor, 'proj-1');
        if (afterBuild.revision !== updated.revision) break;
      }
      expect(afterBuild.revision).not.toBe(updated.revision);

      await writeFile(join(root, '.git/index'), 'idx2');
      let afterGit = afterBuild;
      for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        afterGit = await changes.observe(actor, 'proj-1');
        if (afterGit.revision !== afterBuild.revision) break;
      }
      expect(afterGit.revision).not.toBe(afterBuild.revision);

      // Regular files whose basename happens to match an ignored directory name stay observed.
      await writeFile(join(root, 'src/.cache'), 'cache-file-v2\n');
      let afterDotFile = afterGit;
      for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        afterDotFile = await changes.observe(actor, 'proj-1');
        if (afterDotFile.revision !== afterGit.revision) break;
      }
      expect(afterDotFile.revision).not.toBe(afterGit.revision);

      // Removing a regular file whose basename matches an ignored directory stays observed.
      await new Promise((r) => setTimeout(r, 400));
      const beforeDotUnlink = await changes.observe(actor, 'proj-1');
      await rm(join(root, 'src/.cache'));
      await expect
        .poll(async () => (await changes.observe(actor, 'proj-1')).revision, { timeout: 5000 })
        .not.toBe(beforeDotUnlink.revision);
    } finally {
      await changes.dispose();
    }
  });

  it.skipIf(process.platform === 'win32')(
    'observes changes to a leaf symlink named .local',
    async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-symlink-')));
      roots.push(root);
      await mkdir(join(root, 'src'));
      await mkdir(join(root, '.cache'));
      await writeFile(join(root, 'src/first'), '');
      await writeFile(join(root, 'src/second'), '');
      await symlink('first', join(root, 'src/.local'));
      // Put the replacement in an ignored directory so only the symlink change can
      // advance the watched revision.
      await symlink('second', join(root, '.cache/replacement'));

      const changes = new LocalProjectChanges({
        access: async () => ({ path: root, revision: 1, validate: async () => {} })
      });
      try {
        await vi.waitFor(async () => {
          expect((await changes.observe(actor, 'proj-1')).state).toBe('watching');
        });
        await new Promise((r) => setTimeout(r, 400));
        const before = await changes.observe(actor, 'proj-1');
        await rename(join(root, '.cache/replacement'), join(root, 'src/.local'));
        await vi.waitFor(async () => {
          expect((await changes.observe(actor, 'proj-1')).revision).not.toBe(before.revision);
        });
      } finally {
        await changes.dispose();
      }
    }
  );

  it('keeps watching Git-tracked files inside ignored directories like .serverless/handler.js while skipping untracked neighbors', async () => {
    const { execFileSync } = await import('node:child_process');
    const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-git-tracked-')));
    roots.push(root);
    execFileSync('git', ['init', '-q', root]);
    await mkdir(join(root, '.serverless'), { recursive: true });
    await writeFile(join(root, '.serverless/handler.js'), 'export const handler = () => 1;\n');
    await writeFile(join(root, '.serverless/bundle.zip'), 'untracked-binary-v1');
    execFileSync('git', ['-C', root, 'add', '.serverless/handler.js']);

    const changes = new LocalProjectChanges({
      access: async () => ({ path: root, revision: 1, validate: async () => {} })
    });
    try {
      await vi.waitFor(async () => {
        expect((await changes.observe(actor, 'proj-1')).state).toBe('watching');
      });
      await new Promise((r) => setTimeout(r, 400));
      const baseline = await changes.observe(actor, 'proj-1');

      await writeFile(join(root, '.serverless/bundle.zip'), 'untracked-binary-v2');
      await new Promise((r) => setTimeout(r, 400));
      expect((await changes.observe(actor, 'proj-1')).revision).toBe(baseline.revision);

      await writeFile(join(root, '.serverless/handler.js'), 'export const handler = () => 2;\n');
      await vi.waitFor(
        async () => {
          expect((await changes.observe(actor, 'proj-1')).revision).not.toBe(baseline.revision);
        },
        { timeout: 5000 }
      );
    } finally {
      await changes.dispose();
    }
  });

  it.skipIf(process.platform === 'win32')(
    'ignores untracked or symlink-escaped files in Chokidar fallback and avoids spawning git on non-Git folders',
    async () => {
      const { execFileSync } = await import('node:child_process');
      const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-chokidar-safe-')));
      const outside = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-outside-')));
      roots.push(root, outside);
      execFileSync('git', ['init', '-q', root]);
      await mkdir(join(root, '.serverless'), { recursive: true });
      await writeFile(join(root, '.serverless/tracked.js'), 'v1');
      await writeFile(join(outside, 'secret.txt'), 'outside-v1');
      await symlink(outside, join(root, '.serverless/linked-dir'));
      execFileSync('git', ['-C', root, 'add', '.serverless/tracked.js']);

      // Force Chokidar fallback path even on macOS by setting limits.entries.
      const changes = new LocalProjectChanges(
        { access: async () => ({ path: root, revision: 1, validate: async () => {} }) },
        { entries: 1000 }
      );
      try {
        await vi.waitFor(async () => {
          expect((await changes.observe(actor, 'proj-1')).state).toBe('watching');
        });
        await new Promise((r) => setTimeout(r, 400));

        // Modifying tracked file inside ignored dir updates revision.
        const beforeTracked = await changes.observe(actor, 'proj-1');
        await writeFile(join(root, '.serverless/tracked.js'), 'v2');
        await vi.waitFor(
          async () => {
            expect((await changes.observe(actor, 'proj-1')).revision).not.toBe(
              beforeTracked.revision
            );
          },
          { timeout: 5000 }
        );

        // Untrack the file -> Chokidar unwatch + ignoredPath keeps subsequent edits ignored.
        execFileSync('git', ['-C', root, 'rm', '--cached', '-f', '-q', '.serverless/tracked.js']);
        await new Promise((r) => setTimeout(r, 500));
        const afterUntrack = await changes.observe(actor, 'proj-1');
        await writeFile(join(root, '.serverless/tracked.js'), 'v3');
        await writeFile(join(outside, 'secret.txt'), 'outside-v2');
        await new Promise((r) => setTimeout(r, 400));
        expect((await changes.observe(actor, 'proj-1')).revision).toBe(afterUntrack.revision);
      } finally {
        await changes.dispose();
      }
    }
  );

  it('watches recreated tracked files missing at startup and ignores unauthorized external .git files', async () => {
    const { execFileSync } = await import('node:child_process');
    const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-missing-tracked-')));
    const unlinkedRepo = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-unlinked-')));
    const outsideGitDir = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-outside-git-')));
    roots.push(root, unlinkedRepo, outsideGitDir);

    execFileSync('git', ['init', '-q', root]);
    await mkdir(join(root, '.serverless/sub'), { recursive: true });
    await writeFile(join(root, '.serverless/sub/handler.js'), 'v1');
    execFileSync('git', ['-C', root, 'add', '.serverless/sub/handler.js']);
    await rm(join(root, '.serverless/sub/handler.js'));

    // Force Chokidar path too so nearest-existing-parent watching is exercised on macOS and Linux.
    const changes = new LocalProjectChanges(
      { access: async () => ({ path: root, revision: 1, validate: async () => {} }) },
      { entries: 1000 }
    );
    try {
      await vi.waitFor(async () => {
        expect((await changes.observe(actor, 'proj-missing')).state).toBe('watching');
      });
      await new Promise((r) => setTimeout(r, 400));
      const before = await changes.observe(actor, 'proj-missing');
      await writeFile(join(root, '.serverless/sub/handler.js'), 'recreated-v2');
      await vi.waitFor(
        async () => {
          expect((await changes.observe(actor, 'proj-missing')).revision).not.toBe(before.revision);
        },
        { timeout: 5000 }
      );
    } finally {
      await changes.dispose();
    }

    // Spoofed .git file without reciprocal worktree metadata must not attach external index watchers.
    execFileSync('git', ['init', '-q', outsideGitDir]);
    await writeFile(join(outsideGitDir, 'tracked.txt'), 'v1');
    execFileSync('git', ['-C', outsideGitDir, 'add', 'tracked.txt']);
    await writeFile(join(unlinkedRepo, '.git'), `gitdir: ${join(outsideGitDir, '.git')}\n`);
    const spoofing = new LocalProjectChanges({
      access: async () => ({ path: unlinkedRepo, revision: 1, validate: async () => {} })
    });
    try {
      await vi.waitFor(async () => {
        expect((await spoofing.observe(actor, 'proj-spoof')).state).toBe('watching');
      });
      await new Promise((r) => setTimeout(r, 400));
      const start = await spoofing.observe(actor, 'proj-spoof');
      await writeFile(join(outsideGitDir, 'tracked2.txt'), 'v2');
      execFileSync('git', ['-C', outsideGitDir, 'add', 'tracked2.txt']);
      await new Promise((r) => setTimeout(r, 400));
      expect((await spoofing.observe(actor, 'proj-spoof')).revision).toBe(start.revision);
    } finally {
      await spoofing.dispose();
    }

    // Symlinked .git/index must be rejected before reading, while Chokidar keeps watching external worktree index recreation.
    const symTargetRepo = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-sym-target-')));
    const symIndexRepo = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-sym-index-')));
    const worktreeParent = await realpath(await mkdtemp(join(tmpdir(), 'keeco-proj-wt-parent-')));
    const worktreeChild = join(worktreeParent, 'wt');
    roots.push(symTargetRepo, symIndexRepo, worktreeParent);

    execFileSync('git', ['init', '-q', symTargetRepo]);
    await mkdir(join(symTargetRepo, '.serverless'), { recursive: true });
    await writeFile(join(symTargetRepo, '.serverless/secret.js'), 'v1');
    execFileSync('git', ['-C', symTargetRepo, 'add', '.serverless/secret.js']);

    execFileSync('git', ['init', '-q', symIndexRepo]);
    await mkdir(join(symIndexRepo, '.serverless'), { recursive: true });
    await writeFile(join(symIndexRepo, '.serverless/secret.js'), 'v1');
    await rm(join(symIndexRepo, '.git/index'), { force: true });
    await symlink(join(symTargetRepo, '.git/index'), join(symIndexRepo, '.git/index'));
    const symChanges = new LocalProjectChanges({
      access: async () => ({ path: symIndexRepo, revision: 1, validate: async () => {} })
    });
    try {
      await vi.waitFor(async () => {
        expect((await symChanges.observe(actor, 'proj-sym')).state).toBe('watching');
      });
      await new Promise((r) => setTimeout(r, 400));
      const beforeSym = await symChanges.observe(actor, 'proj-sym');
      await writeFile(join(symIndexRepo, '.serverless/secret.js'), 'v2');
      await new Promise((r) => setTimeout(r, 400));
      expect((await symChanges.observe(actor, 'proj-sym')).revision).toBe(beforeSym.revision);
    } finally {
      await symChanges.dispose();
    }

    execFileSync('git', ['init', '-q', worktreeParent]);
    execFileSync('git', ['-C', worktreeParent, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', worktreeParent, 'config', 'user.name', 'Test']);
    await writeFile(join(worktreeParent, 'init.txt'), 'init');
    execFileSync('git', ['-C', worktreeParent, 'add', 'init.txt']);
    execFileSync('git', ['-C', worktreeParent, 'commit', '-q', '-m', 'init']);
    execFileSync('git', ['-C', worktreeParent, 'worktree', 'add', '-q', worktreeChild]);
    const wtChanges = new LocalProjectChanges(
      { access: async () => ({ path: worktreeChild, revision: 1, validate: async () => {} }) },
      { entries: 1000 }
    );
    try {
      await vi.waitFor(async () => {
        expect((await wtChanges.observe(actor, 'proj-wt')).state).toBe('watching');
      });
      await new Promise((r) => setTimeout(r, 400));
      const beforeWtUnlink = await wtChanges.observe(actor, 'proj-wt');
      const indexFile = join(worktreeParent, '.git/worktrees/wt/index');
      const indexBackup = await realpath(indexFile);
      const saved = await (await import('node:fs/promises')).readFile(indexBackup);
      await rm(indexBackup);
      await vi.waitFor(
        async () => {
          expect((await wtChanges.observe(actor, 'proj-wt')).revision).not.toBe(
            beforeWtUnlink.revision
          );
        },
        { timeout: 5000 }
      );
      const afterUnlink = await wtChanges.observe(actor, 'proj-wt');
      await (await import('node:fs/promises')).writeFile(indexBackup, saved);
      await vi.waitFor(
        async () => {
          expect((await wtChanges.observe(actor, 'proj-wt')).revision).not.toBe(
            afterUnlink.revision
          );
        },
        { timeout: 5000 }
      );
    } finally {
      await wtChanges.dispose();
    }
  });
});
