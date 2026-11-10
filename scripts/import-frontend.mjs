import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, readdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';

const source = process.argv[2] && resolve(process.argv[2]);
if (!source) throw new Error('Usage: npm run frontend:import -- <existing frontend/dist>');
const destination = resolve('public/ui');
if (source === destination || source.startsWith(destination + '/'))
  throw new Error('Source must be outside the imported release');
await mkdir('public', { recursive: true });
const stage = resolve(`public/.ui-stage-${randomUUID()}`);
const backup = resolve(`public/.ui-backup-${randomUUID()}`);
const marker = '.keeco-release.json';
const files = [];
let movedOld = false;
let published = false;
async function copy(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.'))
      throw new Error('Hidden files are not accepted in the public UI release');
    const filename = join(directory, entry.name);
    if ((await lstat(filename)).isSymbolicLink())
      throw new Error('Symlinks are not accepted in the public UI release');
    const output = join(stage, relative(source, filename));
    if (entry.isDirectory()) {
      await mkdir(output, { recursive: true });
      await copy(filename);
    } else if (entry.isFile()) {
      const content = await readFile(filename);
      await writeFile(output, content);
      files.push({
        path: relative(source, filename),
        bytes: content.length,
        sha256: createHash('sha256').update(content).digest('hex')
      });
    } else throw new Error('Unsupported file type in UI release');
  }
}
try {
  if (!(await lstat(join(source, 'index.html'))).isFile())
    throw new Error('Expected an existing frontend build with index.html');
  await mkdir(stage);
  await copy(source);
  const html = await readFile(join(stage, 'index.html'), 'utf8');
  for (const match of html.matchAll(/(?:src|href)=["']\/?(assets\/[^"']+)["']/g)) {
    if (!files.some((file) => file.path === match[1]))
      throw new Error(`Missing entry asset: ${match[1]}`);
  }
  await writeFile(
    join(stage, marker),
    JSON.stringify({ product: 'KeeCo', importedAt: new Date().toISOString(), files }, null, 2) +
      '\n'
  );
  try {
    await lstat(destination);
    const previous = JSON.parse(await readFile(join(destination, marker), 'utf8'));
    if (previous.product !== 'KeeCo') throw new Error('Refusing to replace an unmanaged directory');
    await rename(destination, backup);
    movedOld = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await rename(stage, destination);
  published = true;
  if (movedOld) await rm(backup, { recursive: true });
  console.log(
    `Imported ${files.length} unchanged frontend build files to public/ui. Start/restart the Node service to serve UI and API on one port.`
  );
} catch (error) {
  if (movedOld && !published) await rename(backup, destination);
  throw error;
} finally {
  await rm(stage, { recursive: true, force: true });
}
