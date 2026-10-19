#!/usr/bin/env node
// Explicit release publication only; never called by desktop-build.
// Secrets are read from an ignored file, never argv, URLs, or console output.
import { openAsBlob } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const repo = option('repo', 'tlaic-se/KeeCo');
const tag = option('tag');
const commit = option('commit');
const directory = resolve(option('assets', '.local/desktop-release/publish'));
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !tag || !/^[0-9a-f]{40}$/.test(commit ?? '')) {
  throw new Error(
    'Usage: --repo owner/repo --tag v0.1.0-beta.1 --commit <full SHA> --assets <dir> [--token-file <file>]'
  );
}
const token = (await readFile(option('token-file', '.local/gitee-release.token'), 'utf8')).trim();
if (!token || /\s/.test(token)) throw new Error('Invalid token file');
const base = `https://gitee.com/api/v5/repos/${repo}`;
async function request(path, options = {}, allowed = []) {
  const response = await globalThis.fetch(base + path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...options.headers },
    signal: globalThis.AbortSignal.timeout(15 * 60000),
    redirect: 'error'
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok && !allowed.includes(response.status)) {
    const message = String(body?.message ?? 'Request rejected').replaceAll(token, '[redacted]');
    throw new Error(`Gitee ${options.method ?? 'GET'} ${path}: HTTP ${response.status} ${message}`);
  }
  return { status: response.status, body };
}
const plan = JSON.parse(await readFile(join(directory, 'upload-plan.json'), 'utf8'));
if (
  plan.version !== tag.replace(/^v/, '') ||
  !plan.acceptance?.macOS ||
  !plan.acceptance?.windows
) {
  throw new Error('Missing version or explicit platform acceptance records');
}
// Verify every byte before creating external state. No directory-wide upload.
for (const file of plan.files) {
  if (
    file.name !== basename(file.name) ||
    !/\.(dmg|exe|md|txt|json|cmd|sh|\d{3})$/.test(file.name)
  ) {
    throw new Error(`Unsupported release asset: ${file.name}`);
  }
  const path = join(directory, file.name);
  const info = await stat(path);
  const digest = createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
  if (info.size !== file.bytes || digest !== file.sha256)
    throw new Error(`Asset changed: ${file.name}`);
}
const body = await readFile(join(directory, 'RELEASE-NOTES.md'), 'utf8');
let release = (await request(`/releases/tags/${encodeURIComponent(tag)}`, {}, [404])).body;
if (!release?.id) {
  release = (
    await request('/releases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tag_name: tag,
        name: `KeeCo ${plan.version} 桌面测试版`,
        body,
        prerelease: true,
        target_commitish: commit
      })
    })
  ).body;
  console.log(JSON.stringify({ created: release.id, tag: release.tag_name }));
} else if (!release.prerelease) {
  throw new Error('Existing release is not a prerelease');
} else if (release.body !== body) {
  if (!args.includes('--update-notes'))
    throw new Error('Release notes differ; inspect before using --update-notes');
  await request(`/releases/${release.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: release.name, body, prerelease: true })
  });
}
const existing = (await request(`/releases/${release.id}/attach_files?per_page=100`)).body;
for (const file of plan.files) {
  const already = existing.find((entry) => entry.name === file.name);
  if (already) {
    // Existing attachments cannot be assumed to have the current bytes.
    if (already.size !== file.bytes) throw new Error(`Existing asset differs: ${file.name}`);
    console.log(`Already uploaded (size matches; verify download): ${file.name}`);
    continue;
  }
  const form = new globalThis.FormData();
  form.append('file', await openAsBlob(join(directory, file.name)), file.name);
  const uploaded = (
    await request(`/releases/${release.id}/attach_files`, { method: 'POST', body: form })
  ).body;
  console.log(JSON.stringify({ uploaded: file.name, id: uploaded.id, bytes: file.bytes }));
}
const verified = (await request(`/releases/${release.id}/attach_files?per_page=100`)).body;
const downloads = [];
async function verifyDownload(file) {
  const attachment = verified.find(
    (entry) => entry.name === file.name && entry.size === file.bytes
  );
  if (!attachment) {
    throw new Error(`Release asset is not confirmed: ${file.name}`);
  }
  let url = `${base}/releases/${release.id}/attach_files/${attachment.id}/download`;
  let response;
  for (let hop = 0; hop < 6; hop++) {
    response = await globalThis.fetch(url, {
      headers: hop === 0 ? { Authorization: `Bearer ${token}` } : {},
      redirect: 'manual',
      signal: globalThis.AbortSignal.timeout(15 * 60000)
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get('location');
    if (!location) throw new Error(`Missing download redirect: ${file.name}`);
    url = new URL(location, url).href;
    if (!url.startsWith('https://')) throw new Error('Download must use HTTPS');
    await response.body?.cancel();
  }
  if (!response?.ok) throw new Error(`Download failed: ${file.name} HTTP ${response?.status}`);
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  const digest = hash.digest('hex');
  if (bytes !== file.bytes || digest !== file.sha256)
    throw new Error(`Download checksum failed: ${file.name}`);
  downloads.push({ name: file.name, bytes, sha256: digest, id: attachment.id });
  console.log(`Download SHA-256 verified: ${file.name}`);
}
// Limit simultaneous streams while avoiding one throttled attachment blocking
// all independent downloads. Wait for every result before reporting a failure.
for (let offset = 0; offset < plan.files.length; offset += 4) {
  const results = await Promise.allSettled(
    plan.files.slice(offset, offset + 4).map(verifyDownload)
  );
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length)
    throw new AggregateError(
      failures.map((result) => result.reason),
      'Release download verification failed'
    );
}
downloads.sort((a, b) => a.name.localeCompare(b.name));
await writeFile(
  join(directory, 'publication-result.json'),
  JSON.stringify(
    {
      releaseId: release.id,
      tag,
      commit,
      downloads,
      verifiedAt: new Date().toISOString()
    },
    null,
    2
  )
);
console.log(
  JSON.stringify({ url: `https://gitee.com/${repo}/releases/tag/${tag}`, assets: verified.length })
);
