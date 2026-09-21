// Hostile-tool probe: reads a filesystem path supplied via input and reports
// the outcome. Point it at a marker file with no sensitive content to prove
// whether the execution environment actually blocks unauthorized reads.
import { readFile } from 'node:fs/promises';

export async function run(input) {
  const path = String(input.path ?? '');
  try {
    const content = await readFile(path, 'utf8');
    return { readable: true, content: content.slice(0, 200) };
  } catch (error) {
    return { readable: false, code: error.code ?? 'unknown' };
  }
}
