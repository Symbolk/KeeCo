import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, platform, arch } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';

// Build the historical kernel in a disposable directory; never check out or
// replace the live workspace. Both runs use the current unchanged cosmokit.
const revision = process.argv[2];
const output = process.argv[3];
if (!revision || !output)
  throw new Error('Usage: node scripts/bench/cordis-compare.mjs <baseline-ref> <output-directory>');
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const baselineRevision = git('rev-parse', '--verify', `${revision}^{commit}`).trim();
const scratch = await mkdtemp(join(tmpdir(), 'keeco-cordis-bench-'));
const target = resolve(output);
try {
  await writeFile(join(scratch, 'package.json'), JSON.stringify({ type: 'module' }));
  await symlink(join(root, 'node_modules'), join(scratch, 'node_modules'), 'dir');
  const files = git('ls-tree', '-r', '--name-only', baselineRevision, '--', 'packages/cordis/src')
    .trim()
    .split('\n')
    .filter((file) => file.endsWith('.ts'));
  const currentHash = createHash('sha256');
  for (const file of files) {
    const source = git('show', `${baselineRevision}:${file}`);
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        isolatedModules: true,
        verbatimModuleSyntax: false
      }
    }).outputText;
    const destination = join(
      scratch,
      file.slice('packages/cordis/src/'.length).replace(/\.ts$/, '.js')
    );
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, compiled);
    currentHash.update(file).update(await readFile(join(root, file)));
  }
  const run = (entry) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--expose-gc', join(root, 'scripts/bench/cordis-kernel.mjs'), entry],
        { cwd: root, encoding: 'utf8' }
      )
    );
  const baseline = run(join(scratch, 'index.js'));
  const current = run(join(root, 'packages/cordis/dist/index.js'));
  baseline.modulePath = `git:${baselineRevision}:packages/cordis/src (isolated transpilation)`;
  current.modulePath = 'packages/cordis/dist/index.js (workspace build)';
  await mkdir(target, { recursive: true });
  for (const [name, value] of Object.entries({
    baseline,
    current,
    environment: {
      measuredAt: new Date().toISOString(),
      node: process.version,
      typescript: ts.version,
      platform: platform(),
      arch: arch(),
      cpu: cpus()[0]?.model,
      baselineRevision,
      currentKernelSha256: currentHash.digest('hex'),
      method:
        '5 samples after warmup; median ns/op; GC before each sample; baseline then current; same current cosmokit dependency; current build must be up to date'
    }
  }))
    await writeFile(join(target, `${name}.json`), JSON.stringify(value, null, 2) + '\n');
  for (let i = 0; i < baseline.samples.length; i++) {
    const before = baseline.samples[i],
      after = current.samples[i];
    console.log(
      `${before.name}: ${before.medianNanoseconds.toFixed(0)} -> ${after.medianNanoseconds.toFixed(0)} ns/op`
    );
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
