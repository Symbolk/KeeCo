import { describe, expect, it } from 'vitest';

import type { PrivateFilesBinding } from '../../apps/mobile/src/private-files.js';
import type { SecureStorageBinding } from '../../apps/mobile/src/secure-storage.js';

/**
 * Reusable binding-contract suites (A05, EC-07 / G6 slice 4).
 *
 * The native host bindings cannot be exercised in this workspace, but their
 * CONTRACT can: every future iOS/Android shell adapter is run through these
 * same assertions, and the Node adapters used in tests must pass them first.
 * A contract proven only by the adapter that was written alongside it proves
 * nothing about the next host, so the assertions below state the port's
 * observable semantics, not one implementation's habits.
 */

export interface SecureStorageFixture {
  readonly binding: SecureStorageBinding;
  readonly close?: () => Promise<void> | void;
}

export interface PrivateFilesFixture {
  readonly binding: PrivateFilesBinding;
  readonly close?: () => Promise<void> | void;
}

export function describeSecureStorageBindingContract(
  label: string,
  create: () => SecureStorageFixture | Promise<SecureStorageFixture>
): void {
  describe(`secure-storage binding contract (${label})`, () => {
    it('reports an absent key as null, not an error or empty string', async () => {
      const fixture = await create();
      try {
        expect(fixture.binding.get('keeco.absent')).toBeNull();
      } finally {
        await fixture.close?.();
      }
    });

    it('round-trips a string and replaces the previous value', async () => {
      const fixture = await create();
      try {
        fixture.binding.set('keeco.device-credential', 'first');
        expect(fixture.binding.get('keeco.device-credential')).toBe('first');
        fixture.binding.set('keeco.device-credential', 'second');
        expect(fixture.binding.get('keeco.device-credential')).toBe('second');
      } finally {
        await fixture.close?.();
      }
    });

    it('deletes by key and treats an absent key as removed', async () => {
      const fixture = await create();
      try {
        fixture.binding.set('keeco.device-credential', 'value');
        fixture.binding.delete('keeco.device-credential');
        expect(fixture.binding.get('keeco.device-credential')).toBeNull();
        expect(() => fixture.binding.delete('keeco.never-written')).not.toThrow();
      } finally {
        await fixture.close?.();
      }
    });

    it('returns the stored value unchanged, including multibyte text', async () => {
      const fixture = await create();
      try {
        const value = '凭据-✓-' + 'x'.repeat(64);
        fixture.binding.set('keeco.device-credential', value);
        expect(fixture.binding.get('keeco.device-credential')).toBe(value);
      } finally {
        await fixture.close?.();
      }
    });
  });
}

export function describePrivateFilesBindingContract(
  label: string,
  create: () => PrivateFilesFixture | Promise<PrivateFilesFixture>
): void {
  describe(`private-files binding contract (${label})`, () => {
    it('round-trips text and reports a missing file as null', async () => {
      const fixture = await create();
      try {
        expect(await fixture.binding.read('draft-1')).toBeNull();
        await fixture.binding.write('draft-1', 'hello');
        expect(await fixture.binding.read('draft-1')).toBe('hello');
      } finally {
        await fixture.close?.();
      }
    });

    it('replaces file contents without leaving the old value readable', async () => {
      const fixture = await create();
      try {
        await fixture.binding.write('draft-1', 'old');
        await fixture.binding.write('draft-1', 'new');
        expect(await fixture.binding.read('draft-1')).toBe('new');
        expect(await fixture.binding.list()).toEqual(['draft-1']);
      } finally {
        await fixture.close?.();
      }
    });

    it('removes a file and treats a missing file as removed', async () => {
      const fixture = await create();
      try {
        await fixture.binding.write('draft-1', 'hello');
        await fixture.binding.remove('draft-1');
        expect(await fixture.binding.read('draft-1')).toBeNull();
        await expect(fixture.binding.remove('draft-1')).resolves.toBeUndefined();
      } finally {
        await fixture.close?.();
      }
    });

    it('lists flat file names only, never paths or directories', async () => {
      const fixture = await create();
      try {
        await fixture.binding.write('a', '1');
        await fixture.binding.write('b', '2');
        const names = await fixture.binding.list();
        expect([...names].sort()).toEqual(['a', 'b']);
        for (const name of names) {
          expect(name).not.toContain('/');
          expect(name).not.toContain('\\');
        }
      } finally {
        await fixture.close?.();
      }
    });
  });
}
