import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  APPWEAVE_MCP_UPSTREAM,
  ensureAppWeaveMcpToolchain,
  quarantineAppWeaveMcpStack,
  sealAppWeaveMcpStack,
  verifyAppWeaveMcpSeal
} from '../packages/plugins/src/modules/appweave-mcp/host/toolchain.js';

// The acquisition path (clone + install + build from the pinned internal
// repository) is exercised by the opt-in bridge suite; here we pin the seal
// and admission semantics that keep an admitted stack tamper-evident.

describe('AppWeave MCP toolchain seal', () => {
  it('seals source trees and skips runtime state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-mcp-seal-'));
    try {
      await mkdir(join(root, 'appweave-mcp', 'src'), { recursive: true });
      await writeFile(join(root, 'appweave-mcp', 'src', 'mcp.ts'), 'export {};');
      await mkdir(join(root, 'outputs', '01-evidence'), { recursive: true });
      await writeFile(join(root, 'outputs', '01-evidence', 'capture.json'), '{}');
      await mkdir(join(root, 'node_modules', 'x'), { recursive: true });
      await writeFile(join(root, 'node_modules', 'x', 'index.js'), 'junk');
      const seal = await sealAppWeaveMcpStack(root, APPWEAVE_MCP_UPSTREAM.commit);
      expect(seal).toMatch(/^[0-9a-f]{64}$/u);
      const stored = JSON.parse(await readFile(join(root, 'keeco-source-seal.json'), 'utf8'));
      expect(Object.keys(stored.files)).toEqual(['appweave-mcp/src/mcp.ts']);
      expect(stored.commit).toBe(APPWEAVE_MCP_UPSTREAM.commit);
      expect(await verifyAppWeaveMcpSeal(root)).toBe(true);
      // Any drift in admitted code invalidates the seal.
      await writeFile(join(root, 'appweave-mcp', 'src', 'mcp.ts'), 'export { changed };');
      expect(await verifyAppWeaveMcpSeal(root)).toBe(false);
      // Runtime state under outputs/ stays outside the seal.
      await writeFile(join(root, 'outputs', '01-evidence', 'more.json'), '{}');
      await sealAppWeaveMcpStack(root, APPWEAVE_MCP_UPSTREAM.commit);
      expect(await verifyAppWeaveMcpSeal(root)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses symlinks and detects a missing seal as unverified', async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-mcp-seal-2-'));
    try {
      expect(await verifyAppWeaveMcpSeal(root)).toBe(false);
      await mkdir(join(root, 'contracts'), { recursive: true });
      await writeFile(join(root, 'contracts', 'a.ts'), 'x');
      const { symlink, lstat } = await import('node:fs/promises');
      await symlink('contracts', join(root, 'link')).catch((error: unknown) => {
        // Windows without symlink privileges skips the creation assert below.
        if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
      });
      const info = await lstat(join(root, 'link')).catch(() => null);
      if (info?.isSymbolicLink())
        await expect(sealAppWeaveMcpStack(root, 'c')).rejects.toThrow(/symlink/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('short-circuits on a valid receipt and reports tampered stacks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-mcp-receipt-'));
    try {
      await mkdir(join(root, 'appweave-mcp'), { recursive: true });
      await writeFile(join(root, 'appweave-mcp', 'dist'), 'bundle');
      const seal = await sealAppWeaveMcpStack(root, APPWEAVE_MCP_UPSTREAM.commit);
      await writeFile(
        join(root, 'keeco-installation.json'),
        JSON.stringify({ upstreamSeal: seal })
      );
      const diagnostics: string[] = [];
      const first = await ensureAppWeaveMcpToolchain({
        root,
        onDiagnostic: (event) => diagnostics.push(event.name)
      });
      expect(first).toEqual({ root, seal });
      expect(diagnostics).toEqual([]);
      // A tampered admitted tree is quarantined aside (the acquisition retry
      // runs in the opt-in bridge suite, never against the network here).
      await writeFile(join(root, 'appweave-mcp', 'dist'), 'tampered');
      expect(await verifyAppWeaveMcpSeal(root)).toBe(false);
      const quarantine = await quarantineAppWeaveMcpStack(root);
      const parent = await readdir(dirname(root));
      expect(parent.includes(basename(quarantine))).toBe(true);
      expect(parent.includes(basename(root))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
