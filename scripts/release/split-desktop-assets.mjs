#!/usr/bin/env node
// Adapt an explicit desktop upload plan to Gitee's 100 MB attachment limit.
import { readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';

const directory = resolve(process.argv[2] ?? '.local/desktop-release/publish');
const plan = JSON.parse(await readFile(join(directory, 'upload-plan.json'), 'utf8'));
if (plan.originalInstallers) throw new Error('This plan has already been split');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const limit = 95_000_000;
const originalInstallers = [];
const files = [];
const instructions = [
  '# 下载和合并安装包',
  '',
  'Gitee 单附件限制 100 MB。只下载你所用系统对应的全部分卷到同一目录；分卷不能直接安装。以下操作仅合并和校验，不启动安装程序。macOS 使用终端，Windows 使用 PowerShell。',
  ''
];
for (const entry of plan.files) {
  if (entry.name !== basename(entry.name)) throw new Error('Invalid asset name');
  if (!/\.(dmg|exe)$/.test(entry.name)) {
    if (entry.name !== 'SHA256SUMS.txt') files.push(entry.name);
    continue;
  }
  if (!/^KeeCo-[\w.-]+\.(dmg|exe)$/.test(entry.name)) throw new Error('Invalid installer name');
  const bytes = await readFile(join(directory, entry.name));
  if (bytes.length !== entry.bytes || hash(bytes) !== entry.sha256)
    throw new Error('Original installer changed');
  const parts = [];
  for (let start = 0; start < bytes.length; start += limit) {
    const name = `${entry.name}.${String(parts.length + 1).padStart(3, '0')}`;
    await writeFile(join(directory, name), bytes.subarray(start, start + limit));
    parts.push(name);
    files.push(name);
  }
  // Read the actual written parts in documented order and prove reassembly.
  const assembled = createHash('sha256');
  for (const part of parts) assembled.update(await readFile(join(directory, part)));
  if (assembled.digest('hex') !== entry.sha256) throw new Error('Split round-trip failed');
  originalInstallers.push({ ...entry, parts });
  instructions.push(
    `## ${entry.name}`,
    '',
    `下载：${parts.map((part) => `\`${part}\``).join('、')}。在该目录打开终端执行：`,
    ''
  );
  if (entry.name.endsWith('.exe')) {
    instructions.push(
      '```powershell',
      `cmd /c 'copy /b ${parts.map((part) => `"${part}"`).join('+')} "${entry.name}"'`,
      `if ($LASTEXITCODE -ne 0) { throw 'Merge failed' }`,
      `if ((Get-FileHash -Algorithm SHA256 '.\\${entry.name}').Hash.ToLowerInvariant() -ne '${entry.sha256}') { throw 'SHA256 mismatch; do not install' }`,
      '```',
      ''
    );
  } else {
    instructions.push(
      '```sh',
      `cat ${parts.map((part) => `"${part}"`).join(' ')} > "${entry.name}"`,
      `printf '%s\\n' '${entry.sha256}  ${entry.name}' | shasum -a 256 -c -`,
      '```',
      ''
    );
  }
  instructions.push(
    '只在合并命令成功、校验显示通过时打开安装包；任何分卷缺失或校验失败，都应重新下载对应文件。',
    ''
  );
}
instructions.push(
  '安装步骤、签名提示和验收范围见 `RELEASE-NOTES.md`。`SHA256SUMS.txt` 同时列出完整安装包和所有分卷的 SHA-256。'
);
await writeFile(join(directory, 'MERGE-INSTALLERS.md'), instructions.join('\n') + '\n');
await writeFile(
  join(directory, 'RELEASE-NOTES.md'),
  (await readFile(join(directory, 'RELEASE-NOTES.md'), 'utf8')) +
    '\n---\n\n' +
    instructions.join('\n') +
    '\n'
);
files.push('MERGE-INSTALLERS.md');
const records = [];
for (const name of files)
  records.push({
    name,
    bytes: (await stat(join(directory, name))).size,
    sha256: hash(await readFile(join(directory, name)))
  });
await writeFile(
  join(directory, 'SHA256SUMS.txt'),
  [...originalInstallers, ...records].map(({ name, sha256 }) => `${sha256}  ${name}`).join('\n') +
    '\n'
);
records.push({
  name: 'SHA256SUMS.txt',
  bytes: (await stat(join(directory, 'SHA256SUMS.txt'))).size,
  sha256: hash(await readFile(join(directory, 'SHA256SUMS.txt')))
});
await writeFile(
  join(directory, 'upload-plan.json'),
  JSON.stringify({ ...plan, originalInstallers, files: records }, null, 2)
);
console.log(
  JSON.stringify({
    installers: originalInstallers.length,
    attachments: records.length,
    maxPartBytes: limit,
    roundTrip: 'passed'
  })
);
