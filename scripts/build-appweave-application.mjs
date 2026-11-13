import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
// Ship exact app-owned adapters as a standard app.yaml package. Upstream engine
// cores remain in their pinned Git checkouts, outside the application manifest.
const source = resolve('integrations/appweave');
const target = resolve('packages/plugins/applications/appweave');
async function files(root, prefix = '') {
  const result = new Map();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error('AppWeave package source must not contain symlinks');
    const path = join(root, entry.name),
      name = prefix + entry.name;
    if (entry.isDirectory())
      for (const [key, value] of await files(path, name + '/')) result.set(key, value);
    else if (entry.isFile()) result.set(name, await readFile(path));
    else throw Error('AppWeave package requires regular files');
  }
  return result;
}
const expected = await files(join(source, 'app'));
for (const name of ['toolchain.mjs', 'upstream.lock.json'])
  expected.set(name, await readFile(join(source, name)));
for (const directory of ['patches', 'engine', 'runtime'])
  for (const [name, bytes] of await files(join(source, directory)))
    expected.set(`${directory}/${name}`, bytes);
if (process.argv.includes('--check')) {
  const actual = await files(target);
  if (
    actual.size !== expected.size ||
    [...expected].some(([name, bytes]) => !actual.get(name)?.equals(bytes))
  )
    throw Error('AppWeave application package is stale; run npm run applications:build');
} else {
  await rm(target, { recursive: true, force: true });
  for (const [name, bytes] of expected) {
    const path = join(target, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
}
