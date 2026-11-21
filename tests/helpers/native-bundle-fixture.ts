import type { PluginDeclaration } from '@keeco/contracts';

/** The native archive tests also cover persisted assembly-only releases. */
export function nativeBundleFiles(
  name: string,
  version: string,
  source: string,
  entryId: string,
  capabilities?: Extract<PluginDeclaration, { specVersion: '1.1' }>['capabilities']
) {
  return [
    { path: 'index.js', bytes: Buffer.from(source) },
    {
      path: 'cordis.patch.yml',
      bytes: Buffer.from(
        JSON.stringify([
          ...(capabilities
            ? [
                {
                  keeco: {
                    specVersion: '1.1',
                    displayName: name,
                    summary: name,
                    purpose: 'content',
                    capabilities
                  }
                }
              ]
            : []),
          { insert: [{ id: entryId, name }] }
        ])
      )
    },
    {
      path: 'package.json',
      bytes: Buffer.from(
        JSON.stringify({
          name,
          version,
          type: 'module',
          main: 'index.js',
          keeco: { runtime: { schemaVersion: 1, bundle: { patch: ['cordis.patch.yml'] } } }
        })
      )
    }
  ];
}
