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
import { relative, resolve } from 'node:path';
import YAML from 'yaml';

const flags = process.argv.slice(2);
if (flags.length > 1 || flags.some((flag) => flag !== '--web' && flag !== '--postgres'))
  throw new Error('Usage: npm run setup -- [--web|--postgres]');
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
        `Symlinks are unavailable. Run npm run dev${flags.includes('--web') ? ' web' : ''} -- --config .local/personal/config.yaml.`
      );
    else throw error;
  }
}
