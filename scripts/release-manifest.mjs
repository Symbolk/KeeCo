import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const skip = new Set(['node_modules', 'dist', '.git', '.local', '.docusaurus', 'coverage']);
function walk(dir, ignoreBuild = true) {
  if (/^apps\/mobile\/(android|ios|dist-ui|dist-trusted)(\/|$)/.test(dir)) return [];
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      if (entry.name.startsWith('._')) return []; // macOS archive metadata is not source.
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Source must be self-contained: ${file}`);
      if (entry.isDirectory())
        return skip.has(entry.name) && (ignoreBuild || entry.name !== 'dist')
          ? []
          : walk(file, ignoreBuild);
      if (/\.(tsbuildinfo|log|orig|rej)$/.test(file)) return [];
      if (/^\.env/.test(entry.name) || /\.(pem|key|p12)$/.test(file))
        throw new Error(`Private material must not enter a release: ${file}`);
      return [file];
    });
}
const inputs = [
  ...['apps', 'packages', 'src', 'vendor', 'public', 'migrations', 'migrations-sqlite'].flatMap(
    (p) => walk(p)
  ),
  'package.json',
  'package-lock.json',
  '.npmrc',
  'tsconfig.json',
  'tsconfig.base.json',
  'deploy/Dockerfile',
  'deploy/project-runtime.Dockerfile',
  'deploy/container.yaml',
  '.dockerignore',
  'scripts/release-manifest.mjs',
  'scripts/prepare-terminal-runtime.mjs'
]
  .filter((p) => fs.existsSync(p))
  .sort();
const sourceFiles = inputs.map((file) => ({ file, sha256: sha(fs.readFileSync(file)) }));
const sourceDigest = sha(JSON.stringify(sourceFiles));
if (process.argv.includes('--verify-source')) {
  const saved = JSON.parse(fs.readFileSync('release-manifest.json', 'utf8'));
  if (saved.sourceDigest !== sourceDigest)
    throw new Error('Release source does not match its manifest');
  console.log(`Verified source ${saved.release}`);
} else {
  const artifacts = [
    ...['apps', 'packages'].flatMap((root) =>
      walk(root, false).filter((file) => file.split(path.sep).includes('dist'))
    ),
    ...walk('dist', false)
  ]
    .sort()
    .map((file) => ({ file, sha256: sha(fs.readFileSync(file)) }));
  const manifest = {
    release: `independent-execution-${sourceDigest.slice(0, 12)}`,
    sourceDigest,
    sourceFiles,
    artifacts
  };
  fs.writeFileSync('release-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  console.log(
    JSON.stringify({
      release: manifest.release,
      sourceFiles: sourceFiles.length,
      artifacts: artifacts.length
    })
  );
}
