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
if (flags.some((flag) => flag !== '--web')) throw new Error('Usage: npm run setup -- [--web]');
await mkdir('config', { recursive: true });
let existing = false;
try {
  await lstat('config/local.yaml');
  existing = true;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (existing) console.log('Keeping existing config/local.yaml; no services or data were changed.');
else if (flags.includes('--web')) {
  await copyFile(
    new URL('../config/example.yaml', import.meta.url),
    'config/local.yaml',
    constants.COPYFILE_EXCL
  );
  console.log(
    'Created the generic Web template. Configure an independent PostgreSQL database and controlled credentials before starting the API.'
  );
} else {
  const dataRoot = resolve('.local/personal');
  const filename = resolve(dataRoot, 'config.yaml');
  await mkdir(dataRoot, { recursive: true });
  const config = YAML.parse(
    await readFile(new URL('../config/example.yaml', import.meta.url), 'utf8')
  );
  config.personal = { dataRoot };
  config.database = null;
  config.secrets = null;
  config.models = null;
  config.dev = { ui: { upstream: 'http://127.0.0.1:5173' } };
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
      'Prepared local desktop development. Run npm run dev; the trusted desktop host manages the local owner, SQLite and OS keychain. Configure real models through the application.'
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
