import { relative, sep } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import durations from './serial-durations.json' with { type: 'json' };

const seconds: Readonly<Record<string, number>> = durations;
const sorted = Object.values(seconds).sort((a, b) => a - b);
const middle = Math.floor(sorted.length / 2);
const fallback = (sorted[middle]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2;

export default class SerialSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const { count, index } = this.ctx.config.shard!;
    const estimates = files.map((file) => {
      const path = relative(this.ctx.config.root, file.moduleId).split(sep).join('/');
      return { file, path, seconds: seconds[path] ?? fallback };
    });
    estimates.sort((a, b) => b.seconds - a.seconds || a.path.localeCompare(b.path, 'en'));

    const shards = Array.from({ length: count }, () => ({
      seconds: 0,
      files: [] as TestSpecification[]
    }));
    for (const estimate of estimates) {
      const lightest = shards.reduce((a, b) => (a.seconds <= b.seconds ? a : b));
      lightest.files.push(estimate.file);
      lightest.seconds += estimate.seconds;
    }
    return shards[index - 1]!.files;
  }
}
