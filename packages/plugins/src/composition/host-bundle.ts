import type { EntryOptions } from '@keeco/harness';
import type { StandardPackageSupply } from '@keeco/plugin-platform';
import { hostBundles } from './host-bundles.generated.js';

export interface HostBundle {
  readonly supply: StandardPackageSupply;
  readonly entries: readonly EntryOptions[];
  readonly platforms: readonly string[];
}

/** Compiled from the shipped package.json and cordis.patch.yml files at build time.
 * Native mobile and Node consume the same bytes and Profile output. */
export async function readHostBundle(name: keyof typeof hostBundles): Promise<HostBundle> {
  if (!Object.hasOwn(hostBundles, name)) throw new Error('Unknown host Bundle');
  const record = structuredClone(hostBundles[name]) as unknown as Omit<HostBundle, 'supply'> & {
    supply: Omit<StandardPackageSupply, 'files'> & {
      files: (Omit<StandardPackageSupply['files'][number], 'content'> & {
        content: number[] | string;
      })[];
    };
  };
  return {
    ...record,
    supply: {
      ...record.supply,
      files: record.supply.files.map((file) => ({
        ...file,
        content:
          typeof file.content === 'string'
            ? Uint8Array.from(atob(file.content), (ch) => ch.charCodeAt(0))
            : Uint8Array.from(file.content)
      }))
    }
  };
}
