import { copyFile, mkdir, constants } from 'node:fs/promises';
await mkdir('config', { recursive: true });
try {
  await copyFile('config/example.yaml', 'config/local.yaml', constants.COPYFILE_EXCL);
  console.log('Created config/local.yaml. Existing services and data are not used.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Keeping existing config/local.yaml.');
}
