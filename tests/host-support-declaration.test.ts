import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// Plain-JS release tooling, typed locally below.
// @ts-expect-error untyped plain-JS release tool by design
import * as hostSupportUntyped from '../scripts/release/host-support.mjs';

/**
 * Host support declaration (A05, EC-07/EC-08 / G6 slice 5).
 *
 * `entry.ts` refuses M1/M2 until a host reports every capability, and the
 * packaged desktop must not declare a capability its own verification reports
 * as blocked. The declaration is the machine-readable bridge between those two
 * statements: `verified` requires an existing evidence anchor, `blocked`
 * requires a reason, `manual` requires a step, and a verification report may
 * contradict a claim only by failing the round.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

interface HostCapability {
  readonly name: string;
  readonly status: 'verified' | 'blocked' | 'manual';
  readonly evidence?: readonly string[];
  readonly reason?: string;
  readonly manualStep?: string;
}

interface HostSupportDeclaration {
  readonly version: 1;
  readonly hosts: ReadonlyArray<{
    readonly id: string;
    readonly platform: string;
    readonly capabilities: readonly HostCapability[];
  }>;
}

interface HostSupportModule {
  validateHostSupport(
    declaration: unknown,
    options?: { evidenceExists?: (path: string) => boolean | Promise<boolean> }
  ): Promise<{ ok: boolean; errors: string[] }>;
  checkHostSupportAgainstChecks(
    declaration: HostSupportDeclaration,
    hostId: string,
    checks: ReadonlyArray<{ id: string; status: string }>
  ): { ok: boolean; detail?: string };
  hostIdForPlatform(declaration: HostSupportDeclaration, platform: string): string | null;
}

const hostSupport = hostSupportUntyped as unknown as HostSupportModule;

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DECLARATION_PATH = join(REPO_ROOT, 'apps/desktop/host-support.json');

const roots: string[] = [];

afterAll(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined))
  );
});

async function readDeclaration(): Promise<HostSupportDeclaration> {
  return JSON.parse(await readFile(DECLARATION_PATH, 'utf8')) as HostSupportDeclaration;
}

describe('host support declaration', () => {
  it('the shipped declaration is structurally valid and every verified anchor exists', async () => {
    const declaration = await readDeclaration();
    const verdict = await hostSupport.validateHostSupport(declaration, {
      // Resolve anchors against the repository, independent of the test's cwd.
      evidenceExists: (path) =>
        readFile(join(REPO_ROOT, path)).then(
          () => true,
          () => false
        )
    });
    expect(verdict.errors).toEqual([]);
    expect(verdict.ok).toBe(true);

    // The declaration must not silently claim a mobile tier: no host may mark
    // a native capability verified, because no native shell is provisioned.
    for (const host of declaration.hosts) {
      if (!host.id.startsWith('mobile-')) continue;
      for (const capability of host.capabilities) {
        if (
          capability.name === 'local_sqlite' ||
          capability.name === 'private_files' ||
          capability.name === 'os_secure_storage'
        ) {
          expect(capability.status).not.toBe('verified');
        }
      }
    }
  });

  it('refuses a verified claim whose evidence does not exist', async () => {
    const declaration = await readDeclaration();
    const fabricated: HostSupportDeclaration = {
      version: 1,
      hosts: [
        {
          id: 'desktop-darwin',
          platform: 'darwin',
          capabilities: [
            {
              name: 'release-manifest',
              status: 'verified',
              evidence: ['tests/does-not-exist.test.ts']
            }
          ]
        }
      ]
    };
    const verdict = await hostSupport.validateHostSupport(fabricated, {
      evidenceExists: (path) =>
        readFile(join(REPO_ROOT, path)).then(
          () => true,
          () => false
        )
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.errors.join('\n')).toContain(
      'cites missing evidence tests/does-not-exist.test.ts'
    );
    // The real declaration is unaffected by the fabricated one.
    expect(declaration.hosts.length).toBeGreaterThan(0);
  });

  it('requires a reason for blocked and a step for manual', async () => {
    const verdict = await hostSupport.validateHostSupport(
      {
        version: 1,
        hosts: [
          {
            id: 'desktop-darwin',
            platform: 'darwin',
            capabilities: [
              { name: 'signature', status: 'blocked' },
              { name: 'real-hardware-execution', status: 'manual', manualStep: 'missing.md' }
            ]
          }
        ]
      },
      { evidenceExists: () => false }
    );
    expect(verdict.ok).toBe(false);
    const errors = verdict.errors.join('\n');
    expect(errors).toContain('signature is blocked without a reason');
    expect(errors).toContain('cites missing manual step missing.md');
  });

  it('fails the round when a verification report contradicts a verified claim', async () => {
    const declaration = await readDeclaration();
    const contradicted = hostSupport.checkHostSupportAgainstChecks(declaration, 'desktop-darwin', [
      { id: 'signature', status: 'blocked' },
      { id: 'update-channel', status: 'blocked' },
      { id: 'host-control', status: 'pass' }
    ]);
    expect(contradicted.ok).toBe(true);

    const overclaim = hostSupport.checkHostSupportAgainstChecks(
      {
        version: 1,
        hosts: [
          {
            id: 'desktop-darwin',
            platform: 'darwin',
            capabilities: [{ name: 'signature', status: 'verified', evidence: ['package.json'] }]
          }
        ]
      },
      'desktop-darwin',
      [{ id: 'signature', status: 'blocked' }]
    );
    expect(overclaim.ok).toBe(false);
    expect(overclaim.detail).toContain('signature=verified but check reports blocked');
  });

  it('maps each declared platform to one host id', async () => {
    const declaration = await readDeclaration();
    expect(hostSupport.hostIdForPlatform(declaration, 'darwin')).toBe('desktop-darwin');
    expect(hostSupport.hostIdForPlatform(declaration, 'linux')).toBe('desktop-linux');
    expect(hostSupport.hostIdForPlatform(declaration, 'ios')).toBe('mobile-ios');
    expect(hostSupport.hostIdForPlatform(declaration, 'plan9')).toBeNull();
  });
});
