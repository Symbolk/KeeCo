import { spawnSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  constants,
  lstat,
  readFile,
  realpath,
  symlink,
  writeFile
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import YAML from 'yaml';

const flags = process.argv.slice(2);
if (
  new Set(flags).size !== flags.length ||
  flags.some((flag) => !['--postgres', '--config-only'].includes(flag))
)
  throw new Error('Usage: npm run setup -- [--postgres] [--config-only]');
await mkdir('config', { recursive: true });
const postgres = flags.includes('--postgres');
const localConfig = postgres ? 'config/web.local.yaml' : 'config/local.yaml';
let existing = false;
try {
  await lstat(localConfig);
  existing = true;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (existing) console.log(`Keeping existing ${localConfig}; no services or data were changed.`);
else if (postgres) {
  await copyFile(
    new URL('../config/example.yaml', import.meta.url),
    localConfig,
    constants.COPYFILE_EXCL
  );
  console.log(
    'Created config/web.local.yaml for PostgreSQL. Configure the database and credentials, then run npm run dev web -- --config config/web.local.yaml.'
  );
} else {
  const dataRoot = resolve('.local/personal');
  const filename = resolve(dataRoot, 'config.yaml');
  await mkdir(dataRoot, { recursive: true });
  const desktopTemplate = await readFile(
    new URL('../apps/desktop/resources/config.desktop.yaml', import.meta.url),
    'utf8'
  );
  const config = YAML.parse(
    desktopTemplate
      .replaceAll('{{port}}', '9900')
      .replaceAll('{{dataRoot}}', () => JSON.stringify(dataRoot))
  );
  config.dev = { ui: { upstream: 'http://127.0.0.1:9901' } };
  try {
    await writeFile(filename, YAML.stringify(config), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const saved = YAML.parse(await readFile(filename, 'utf8'));
    if (
      !saved ||
      saved.database != null ||
      typeof saved.personal?.dataRoot !== 'string' ||
      (await realpath(resolve(saved.personal.dataRoot))) !== (await realpath(dataRoot))
    ) {
      throw new Error(
        'Existing personal configuration is not a local desktop profile. Review it explicitly; setup did not overwrite or activate it.',
        { cause: error }
      );
    }
  }
  try {
    await symlink(relative(resolve('config'), filename), 'config/local.yaml', 'file');
    console.log(
      'Prepared local SQLite development. Run npm run dev for desktop or npm run dev web for the browser.'
    );
  } catch (error) {
    if (error.code === 'EEXIST') console.log('Keeping concurrently created config/local.yaml.');
    else if (process.platform === 'win32' && error.code === 'EPERM')
      console.log(
        'Symlinks are unavailable. Run npm run dev -- --config .local/personal/config.yaml.'
      );
    else throw error;
  }
}

if (!flags.includes('--config-only')) installChromium();

function installChromium() {
  // The browser panel's Playwright provider refuses sessions until the pinned
  // Chromium build exists on this host (availability check in the provider), so
  // setup provisions it. Resolved from the workspace that declares the pin, and
  // run through process.execPath because Windows only spawns npm through a shell.
  const requirePlaywright = createRequire(
    new URL('../packages/plugins/src/modules/browser/playwright/package.json', import.meta.url)
  );
  let playwrightPackage;
  try {
    playwrightPackage = requirePlaywright.resolve('playwright/package.json');
  } catch (error) {
    throw new Error('Playwright is not installed. Run npm ci before npm run setup.', {
      cause: error
    });
  }
  const playwrightCli = join(dirname(playwrightPackage), 'cli.js');
  const browserRuntime = spawnSync(process.execPath, [playwrightCli, 'install', 'chromium'], {
    stdio: 'inherit'
  });
  if (browserRuntime.error) throw browserRuntime.error;
  if (browserRuntime.status !== 0)
    throw new Error(
      'Chromium runtime install failed. Re-run npm run setup, or run: npm exec --workspace @keeco/browser-use-playwright -- playwright install chromium'
    );
  console.log('Installed the Chromium runtime for the session browser panel.');
}
