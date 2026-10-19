import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import type { Plugin } from 'vite';

/** Ship PDF.js data with its installed version, for offline/local reading. */
export function pdfAssetsPlugin(): Plugin {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve('pdfjs-dist/package.json'));
  const files = new Map<string, string>();
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      if (entry.isFile())
        files.set(
          `office-pdf-assets/${directory}/${entry.name}`,
          join(root, directory, entry.name)
        );
    }
  }
  return {
    name: 'keeco-pdf-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.get((request.url?.split('?')[0] ?? '').replace(/^\//, ''));
        if (!file) return next();
        response.setHeader(
          'Content-Type',
          file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
        );
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, path] of files)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
    }
  };
}
