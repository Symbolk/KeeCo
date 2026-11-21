// Select the roots checked by the system CI. TypeScript still follows imports
// from those roots, including any plugin implementation used by the shipped app.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ciDirectory, relativeFile, root, writeJson } from './common.mjs';
import { isPluginPath } from './system-scope.mjs';

const require = createRequire(import.meta.url);
const client = join(root, 'src/client');
const sources = execFileSync('git', ['ls-files', '-z'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024
})
  .split('\0')
  .filter((file) => file && !isPluginPath(file));
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' });

async function lint(directory, files) {
  const from = createRequire(join(directory, 'package.json'));
  const { ESLint } = from('eslint');
  const engine = new ESLint({
    cwd: root,
    overrideConfigFile: join(directory, 'eslint.config.js'),
    warnIgnored: false,
    errorOnUnmatchedPattern: false
  });
  const results = await engine.lintFiles(files);
  const formatter = await engine.loadFormatter('stylish');
  const output = formatter.format(results);
  if (output) console.log(output);
  if (results.some((result) => result.errorCount)) throw new Error('System lint failed');
}

function typecheck(directory, config, output) {
  const from = createRequire(join(directory, 'package.json'));
  const ts = from('typescript');
  const path = join(directory, config);
  const options = ts.getParsedCommandLineOfConfigFile(
    path,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (error) => {
        throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
      }
    }
  );
  if (!options || options.errors.length) throw new Error(`Cannot resolve ${path}`);
  const files = options.fileNames.filter(
    (file) => file.endsWith('.d.ts') || !isPluginPath(relativeFile(root, file))
  );
  if (!files.length) throw new Error(`No system sources in ${config}`);
  const target = join(ciDirectory, output);
  writeJson(target, { extends: path, files, include: [] });
  run(process.execPath, [
    '--max-old-space-size=8192',
    from.resolve('typescript/bin/tsc'),
    '-p',
    target,
    '--noEmit'
  ]);
}

switch (process.argv[2]) {
  case 'lint': {
    // Publication, documentation and import/ownership boundaries cover the whole deliverable.
    run('npm', ['run', 'check:public-source']);
    run('npm', ['run', 'check:documentation']);
    const code = sources.filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    await lint(
      root,
      code.filter((file) => !file.startsWith('src/client/'))
    );
    run(process.execPath, ['scripts/check-boundaries.mjs']);
    run(process.execPath, ['scripts/check-style-tokens.mjs', '--system']);
    await lint(
      client,
      code.filter((file) => file.startsWith('src/client/'))
    );
    run('npm', ['run', 'test:node', '-w', '@keeco/client']);
    break;
  }
  case 'typecheck':
    typecheck(root, 'tsconfig.tools.json', 'tsconfig.tools.json');
    typecheck(client, 'tsconfig.json', 'tsconfig.client.json');
    break;
  case 'format': {
    const cli = join(require.resolve('prettier/package.json'), '../bin/prettier.cjs');
    // Keep each argument vector well below the runner's exec limit.
    for (let start = 0; start < sources.length; start += 900) {
      run(process.execPath, [
        cli,
        '--check',
        '--ignore-unknown',
        '--',
        ...sources.slice(start, start + 900)
      ]);
    }
    break;
  }
  default:
    throw new Error('Expected lint, typecheck or format');
}
