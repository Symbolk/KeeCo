import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
// Ship exact app-owned adapters as a standard app.yaml package. Upstream engine
// cores remain in their pinned Git checkouts, outside the application manifest.
const source = resolve('integrations/klein');
const target = resolve('packages/plugins/applications/klein');
async function files(root, prefix = '') {
  const result = new Map();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error('Klein package source must not contain symlinks');
    const path = join(root, entry.name),
      name = prefix + entry.name;
    if (entry.isDirectory())
      for (const [key, value] of await files(path, name + '/')) result.set(key, value);
    else if (entry.isFile()) result.set(name, await readFile(path));
    else throw Error('Klein package requires regular files');
  }
  return result;
}
const expected = await files(join(source, 'app'));
expected.set('engine/server.mjs', await readFile(join(source, 'engine/server.mjs')));
for (const name of ['compile-app.mjs', 'upstream.lock.json'])
  expected.set('compiler/' + name, await readFile(join(source, name)));
for (const directory of ['profiles', 'patches', 'engine'])
  for (const [name, bytes] of await files(join(source, directory)))
    expected.set(`compiler/${directory}/${name}`, bytes);
if (process.argv.includes('--check')) {
  const actual = await files(target);
  if (
    actual.size !== expected.size ||
    [...expected].some(([name, bytes]) => !actual.get(name)?.equals(bytes))
  )
    throw Error('Klein application package is stale; run npm run applications:build');
} else {
  await rm(target, { recursive: true, force: true });
  for (const [name, bytes] of expected) {
    const path = join(target, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
}
