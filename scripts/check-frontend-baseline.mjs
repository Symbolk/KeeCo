import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const source = process.argv[2] ?? '.';
if (source !== '.')
  throw new Error('Pass no argument: the baseline tracks the migrated src/client tree.');
const baseline = JSON.parse(await readFile('docs/compatibility/frontend-baseline.json', 'utf8'));
let changes = 0;
for (const entry of baseline.files) {
  const digest = createHash('sha256')
    .update(await readFile(resolve(source, entry.path)))
    .digest('hex');
  if (digest !== entry.sha256) {
    console.error(`Changed contract baseline: ${entry.path}`);
    changes++;
  }
}
if (changes) process.exitCode = 1;
else
  console.log(
    `Verified ${baseline.files.length} frontend contract files unchanged. Full business compatibility is not yet implemented.`
  );
