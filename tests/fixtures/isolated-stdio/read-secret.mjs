import { readFileSync } from 'node:fs';

const target = process.argv[2];
try {
  const text = readFileSync(target, 'utf8');
  process.stdout.write(`readable:${text}\n`);
} catch (error) {
  process.stdout.write(`denied:${error.code ?? 'error'}\n`);
}
process.exit(0);
