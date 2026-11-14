/** Current Bundle bytes for isolated native Cordis protocol tests. */
export function nativeBundleFiles(name: string, version: string, source: string, entryId: string) {
  return [
    { path: 'index.js', bytes: Buffer.from(source) },
    {
      path: 'cordis.patch.yml',
      bytes: Buffer.from(JSON.stringify([{ insert: [{ id: entryId, name }] }]))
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
