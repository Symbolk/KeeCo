const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Keep Docusaurus' theme bootstrap compatible with the gateway's strict CSP.
// Only trusted build output is processed; request content never becomes script.
module.exports = function externalScripts() {
  return {
    name: 'keeco-documentation-external-scripts',
    async postBuild({ outDir, baseUrl }) {
      const assetDir = path.join(outDir, 'assets/js');
      await fs.mkdir(assetDir, { recursive: true });
      async function walk(directory) {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          const file = path.join(directory, entry.name);
          if (entry.isDirectory()) {
            await walk(file);
            continue;
          }
          if (!entry.name.endsWith('.html')) continue;
          let html = await fs.readFile(file, 'utf8');
          for (const match of [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]) {
            const name = `bootstrap-${createHash('sha256').update(match[1]).digest('hex').slice(0, 20)}.js`;
            await fs.writeFile(path.join(assetDir, name), match[1]);
            html = html.replace(match[0], `<script src="${baseUrl}assets/js/${name}"></script>`);
          }
          await fs.writeFile(file, html);
        }
      }
      await walk(outDir);
    }
  };
};
