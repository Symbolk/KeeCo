import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { parseArgs } from 'node:util';
import {
  agentPluginToManifest,
  manifestToAgentPlugin,
  importManifestPackage
} from '@keeco/imports';
import { buildPluginTarget } from '@keeco/plugins/compatibility/dsh';
import { pluginPackagePathSchema } from '@keeco/contracts';
import { readReleaseDirectory } from './protocols/check-keeco-manifest.mjs';

async function convert() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      to: { type: 'string' },
      name: { type: 'string' },
      version: { type: 'string' }
    }
  });
  if (positionals.length !== 2 || !['dsh', 'keeco', 'agent-plugins'].includes(values.to))
    throw Error(
      'Usage: npm run plugin:convert -- --to keeco|dsh|agent-plugins [--name @scope/target] [--version x.y.z] <source-directory> <new-directory>'
    );
  const [source, output] = positionals.map((p) => resolve(p));
  const nested = relative(source, output);
  if (!nested || (!nested.startsWith('..' + sep) && nested !== '..' && !isAbsolute(nested)))
    throw Error('Choose an output directory outside the source');
  const release = await readReleaseDirectory(source);
  let { files, directories } = release;
  const has = (path) => files.some((f) => f.path === path);
  let digest;
  if (values.to === 'agent-plugins')
    ({ files, directories } = manifestToAgentPlugin(files, directories));
  else if (values.to === 'keeco' && has('plugin.json') && !has('keeco.yaml'))
    ({ files, directories } = agentPluginToManifest({
      market: 'agent-plugins',
      files,
      directories
    }));
  else {
    if (values.to === 'dsh' && has('keeco.yaml'))
      files = importManifestPackage(files, directories).supply.files;
    const file = files.find((f) => f.path === 'package.json');
    if (!file || !values.name)
      throw Error('Bundle targets require package.json and --name with a distinct npm coordinate');
    const pkg = JSON.parse(new globalThis.TextDecoder().decode(file.content));
    const target = buildPluginTarget({
      files,
      target: values.to,
      name: values.name,
      version: values.version ?? pkg.version
    });
    if (!target.targetDigest)
      throw Error(target.findings.map((f) => f.path + ' [' + f.code + '] ' + f.message).join('\n'));
    files = target.files;
    directories = [];
    digest = target.targetDigest;
  }
  for (const path of [...directories, ...files.map((f) => f.path)])
    if (pluginPackagePathSchema.parse(path) !== path) throw Error('Invalid output path: ' + path);
  await mkdir(output); // Exclusive creation preserves any previous release on failure.
  try {
    for (const path of directories) await mkdir(join(output, path), { recursive: true });
    for (const file of files) {
      const path = join(output, file.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.content, {
        flag: 'wx',
        mode: release.modes.get(file.path) ?? 0o644
      });
    }
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
  console.log(JSON.stringify({ target: values.to, output, files: files.length, digest }));
}
try {
  await convert();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
