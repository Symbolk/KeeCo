#!/usr/bin/env node
// Prepare public metadata locally. This command never uploads or changes a live channel.
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import semver from 'semver';
import { isDesktopVersion } from '../../apps/desktop/src/version.ts';

async function digest(path, algorithm) {
  const hash = createHash(algorithm);
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, value: hash.digest(algorithm === 'sha512' ? 'base64' : 'hex') };
}

/** Plan paths are local build outputs. Acceptance text must describe actual results. */
export async function prepareDesktopChannel({ plan, output, privateKey = null }) {
  if (plan.candidateName !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(plan.candidateName))
    throw new Error('Invalid isolated candidate channel');
  if (
    plan.schemaVersion !== 1 ||
    !['stable', 'beta'].includes(plan.channel) ||
    !isDesktopVersion(plan.version) ||
    (plan.channel === 'stable') !== (semver.prerelease(plan.version) === null) ||
    !Array.isArray(plan.targets) ||
    !plan.targets.length ||
    plan.targets.length > 4
  )
    throw new Error('Invalid channel plan');
  const root = new URL(plan.downloadRoot);
  if (
    root.protocol !== 'https:' ||
    root.username ||
    root.password ||
    root.search ||
    root.hash ||
    root.pathname !== '/downloads/desktop/'
  )
    throw new Error('Invalid public download root');
  const key = privateKey ? createPrivateKey(privateKey) : null;
  if (key && key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 release key');
  const seen = new Set();
  const downloads = [];
  const feeds = [];
  const assets = [];
  for (const target of plan.targets) {
    const targetKey = `${target.platform}-${target.arch}`;
    if (
      !['darwin', 'win32'].includes(target.platform) ||
      !['arm64', 'x64'].includes(target.arch) ||
      seen.has(targetKey) ||
      typeof target.acceptance !== 'string' ||
      !target.acceptance.trim() ||
      target.acceptance.length > 500
    )
      throw new Error('Invalid target or missing actual acceptance status');
    seen.add(targetKey);
    const names = await readdir(target.directory);
    const extension = target.platform === 'darwin' ? '.dmg' : '.exe';
    const installer = `KeeCo-${plan.version}-${target.platform === 'darwin' ? 'mac' : 'win'}-${target.arch}${extension}`;
    if (!names.includes(installer)) throw new Error(`Missing installer: ${installer}`);
    const installerHash = await digest(join(target.directory, installer), 'sha256');
    const urlFor = (name) => new URL(`v${plan.version}/${encodeURIComponent(name)}`, root).href;
    downloads.push({
      platform: target.platform,
      arch: target.arch,
      version: plan.version,
      url: urlFor(installer),
      bytes: installerHash.bytes,
      sha256: installerHash.value,
      acceptance: target.acceptance
    });
    if (key) {
      if (!plan.candidateName && target.updateAccepted !== true)
        throw new Error(`Update installation acceptance is required: ${targetKey}`);
      const metadataName = `${plan.channel === 'stable' ? 'latest' : 'beta'}${target.platform === 'darwin' ? '-mac' : ''}.yml`;
      const info = yaml.load(await readFile(join(target.directory, metadataName), 'utf8'));
      if (
        info.version !== plan.version ||
        !Array.isArray(info.files) ||
        !info.files.length ||
        info.packages
      )
        throw new Error('Unexpected builder update metadata');
      const requiredExtension = target.platform === 'darwin' ? '.zip' : '.exe';
      if (!info.files.some((file) => file.url.endsWith(requiredExtension)))
        throw new Error('Missing update payload');
      const verifiedFiles = [];
      for (const file of info.files) {
        const name = decodeURIComponent(file.url);
        if (
          basename(name) !== name ||
          !name.startsWith(`KeeCo-${plan.version}-`) ||
          !name.includes(`-${target.arch}.`)
        )
          throw new Error('Unexpected update artifact path');
        const actual = await digest(join(target.directory, name), 'sha512');
        if (actual.value !== file.sha512 || actual.bytes !== file.size)
          throw new Error(`Update artifact hash mismatch: ${name}`);
        if (name.endsWith(requiredExtension) && !names.includes(`${name}.blockmap`))
          throw new Error(`Missing blockmap: ${name}`);
        verifiedFiles.push({ url: urlFor(name), sha512: file.sha512, size: file.size });
      }
      const payload = Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          channel: plan.channel,
          platform: target.platform,
          arch: target.arch,
          updateInfo: {
            version: plan.version,
            releaseDate: info.releaseDate,
            files: verifiedFiles
          }
        })
      );
      feeds.push({
        name: `${targetKey}.json`,
        data: {
          payload: payload.toString('base64'),
          signature: sign(null, payload, key).toString('base64')
        }
      });
    }
    // Explicit immutable public assets; never include signing files or private build evidence.
    for (const name of names.filter(
      (name) =>
        name.startsWith(`KeeCo-${plan.version}-`) &&
        name.includes(`-${target.arch}.`) &&
        /\.(exe|dmg|zip|blockmap)$/.test(name)
    )) {
      const actual = await digest(join(target.directory, name), 'sha256');
      assets.push({
        source: join(target.directory, name),
        name,
        bytes: actual.bytes,
        sha256: actual.value
      });
    }
  }
  // All validation precedes writes; the output directory must be new.
  await mkdir(output, { recursive: false });
  const write = (name, data) =>
    writeFile(join(output, name), `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
  await write('downloads.json', { schemaVersion: 1, downloads });
  for (const feed of feeds) await write(feed.name, feed.data);
  await write('publication-plan.json', {
    schemaVersion: 1,
    version: plan.version,
    channel: plan.channel,
    assetDirectory: `desktop/v${plan.version}/`,
    metadataDirectory: plan.candidateName
      ? `desktop/channels/acceptance/${plan.candidateName}/`
      : `desktop/channels/${plan.channel}/`,
    candidateOnly: Boolean(plan.candidateName),
    assets,
    note: 'Upload and verify immutable assets first. Atomically replace metadata only after HTTPS/hash/Range and installed-update acceptance. publication-plan.json contains local paths and must not be published.'
  });
  return { downloads: downloads.length, signedFeeds: feeds.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const index = args.indexOf(`--${name}`);
    if (index < 0) return null;
    const next = args[index + 1];
    if (!next || next.startsWith('--')) throw new Error(`Missing value for --${name}`);
    return next;
  };
  if (!option('plan') || !option('output'))
    throw new Error(
      'Usage: desktop-channel.mjs --plan plan.json --output NEW_DIRECTORY [--private-key PRIVATE_FILE]'
    );
  const plan = JSON.parse(await readFile(option('plan'), 'utf8'));
  const privateKey = option('private-key') ? await readFile(option('private-key'), 'utf8') : null;
  console.log(
    JSON.stringify(
      await prepareDesktopChannel({ plan, output: resolve(option('output')), privateKey })
    )
  );
}
