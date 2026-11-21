import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { writeJson } from './common.mjs';

// `vitest list --filesOnly` lists the whole project even when --shard is set.
// Apply the configured sequencer just as Vitest does before executing a run.
const require = createRequire(join(process.cwd(), 'package.json'));
const { createVitest } = await import(pathToFileURL(require.resolve('vitest/node')).href);
const args = JSON.parse(process.argv[2]);
const options = { watch: false };
const filters = [];
for (const arg of args) {
  if (arg.startsWith('--project=')) options.project = [arg.slice('--project='.length)];
  else if (arg.startsWith('--shard=')) {
    options.shard = arg.slice('--shard='.length);
  } else if (!arg.startsWith('--')) filters.push(arg);
}
const vitest = await createVitest('test', options);
try {
  let specs = await vitest.globTestSpecifications(filters);
  if (options.shard) {
    const sequencer = new vitest.config.sequence.sequencer(vitest);
    specs = await sequencer.shard(specs);
  }
  writeJson(
    process.argv[3],
    specs.map((spec) => ({ file: spec.moduleId }))
  );
} finally {
  await vitest.close();
}
