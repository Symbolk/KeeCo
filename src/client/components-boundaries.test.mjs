import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import postcss from 'postcss';

const root = path.dirname(fileURLToPath(import.meta.url));
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
      )
    )
  ).flat();
}
test('KeeCo component entry points own UI dependencies and styling', async () => {
  const violations = [];
  for (const tree of ['app', 'admin', 'shared', 'components'])
    for (const file of await walk(path.join(root, tree))) {
      if (!/\.(tsx?|css)$/.test(file) || file.includes('.test.')) continue;
      const source = await readFile(file, 'utf8'),
        rel = path.relative(root, file);
      if (source.includes('@tlaic/shared')) violations.push(`${rel}: legacy shared alias`);
      if (file.endsWith('.css')) {
        if (tree === 'components') continue;
        postcss.parse(source).walkRules((rule) => {
          if (
            /\.ant-|\.agent-(?:composer|input-composer|home-)|\.tm-search-input|\.system-window-controls|\.desktop-(?:application-(?:dock|window)|window-)/.test(
              rule.selector
            )
          )
            violations.push(`${rel}: component selector ${rule.selector}`);
        });
        continue;
      }
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      function check(n) {
        const spec =
          ts.isImportDeclaration(n) || ts.isExportDeclaration(n)
            ? n.moduleSpecifier?.text
            : undefined;
        if (spec) {
          if (tree !== 'components' && spec === 'antd')
            violations.push(`${rel}: import basic instead of antd`);
          if (tree === 'components' && spec.startsWith('.')) {
            const target = path.relative(root, path.resolve(path.dirname(file), spec));
            if (/^(app|admin)\//.test(target))
              violations.push(`${rel}: reverse dependency ${spec}`);
            if (rel.startsWith('components/basic/') && target.startsWith('components/advanced/'))
              violations.push(`${rel}: basic depends on advanced`);
          }
          if (rel.startsWith('components/basic/') && spec.startsWith('@keeco/components/advanced'))
            violations.push(`${rel}: basic depends on advanced`);
        }
        ts.forEachChild(n, check);
      }
      check(sf);
    }
  assert.deepEqual(violations, []);
});
