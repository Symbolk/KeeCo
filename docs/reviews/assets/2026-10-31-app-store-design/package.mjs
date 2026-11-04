// Package the current atlas from scratch so excluded scenes cannot survive a zip update.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { scenarios } from './scenarios.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../../../..');
const staging = path.join(root, 'tmp/pdfs/keeco-store/current-delivery');
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(path.join(staging, 'sources'), { recursive: true });
const pdf = 'keeco-app-store-design-atlas.pdf';
fs.copyFileSync(path.join(root, 'output/pdf', pdf), path.join(staging, pdf));
fs.writeFileSync(
  path.join(staging, 'index.html'),
  fs
    .readFileSync(path.join(dir, 'index.html'), 'utf8')
    .replace('../../../../output/pdf/' + pdf, pdf)
);
fs.writeFileSync(
  path.join(staging, 'README.md'),
  fs
    .readFileSync(path.join(dir, 'README.md'), 'utf8')
    .replace('项目 output/pdf/' + pdf, '[PDF 图纸册](' + pdf + ')')
);
for (const name of [
  'scene-manifest.json',
  'verification.json',
  'navigation-verification.json',
  'product-verification.json',
  'capability-verification.json',
  'pdf-verification.json'
])
  fs.copyFileSync(path.join(dir, name), path.join(staging, name));
for (const name of ['screens', 'review-previews'])
  fs.cpSync(path.join(dir, name), path.join(staging, name), { recursive: true });
for (const name of [
  'capabilities.mjs',
  'capability-views.js',
  'capability-verify.mjs',
  'scenarios.mjs',
  'views.js',
  'atlas.css',
  'build.mjs',
  'verify.mjs',
  'product-verify.mjs',
  'export.mjs',
  'package.mjs'
])
  fs.copyFileSync(path.join(dir, name), path.join(staging, 'sources', name));
fs.cpSync(path.join(dir, 'previews'), path.join(staging, 'sources/previews'), { recursive: true });
fs.writeFileSync(
  path.join(staging, 'sources/README.md'),
  '# 图纸源文件\n\n根目录 index.html 可直接打开。源文件用于 KeeCo 工作区中的 docs/reviews/assets/2026-10-31-app-store-design/，构建依赖项目主题、令牌与 Playwright。源文件保留历史定义，当前导出的场景以根目录 scene-manifest.json 为准；被移出的智能体使用图纸不在当前输出中。\n'
);
const screens = fs.readdirSync(path.join(staging, 'screens')).filter((n) => n.endsWith('.png'));
if (
  screens.length !== scenarios.length ||
  screens.some((n) => !scenarios.some((s) => n === s.id + '.png'))
)
  throw Error('Screenshot scope mismatch');
const info = execFileSync('pdfinfo', [path.join(staging, pdf)], { encoding: 'utf8' });
if (Number(info.match(/Pages:\s+(\d+)/)?.[1]) !== scenarios.length)
  throw Error('PDF page count mismatch');
const archive = path.join(root, 'tmp/pdfs/keeco-store/current-kit.zip');
fs.rmSync(archive, { force: true });
execFileSync('zip', ['-q', '-r', archive, '.'], { cwd: staging });
execFileSync('unzip', ['-tq', archive]);
fs.renameSync(archive, path.join(root, 'output/keeco-app-store-design-kit.zip'));
console.log(
  JSON.stringify({
    scenes: scenarios.length,
    screens: screens.length,
    pdfPages: scenarios.length,
    package: 'output/keeco-app-store-design-kit.zip'
  })
);
