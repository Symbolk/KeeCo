/** Regenerate src/persona-fixtures.ts from fixtures/persona/*.md (byte-identity). */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const names = ['SOUL', 'USER', 'AGENTS', 'TOOLS'];
let out = `/**
 * Generated from fixtures/persona/*.md (legacy embedded persona samples).
 * Byte-identity is asserted by tests/memory-workbench.test.ts; regenerate with:
 *   node packages/memory-workbench/scripts/sync-persona-fixtures.mjs
 */

`;
for (const name of names) {
  const content = readFileSync(join(root, 'fixtures/persona', `${name}.md`), 'utf8');
  out += `export const PERSONA_${name}: string = ${JSON.stringify(content)};\n\n`;
}
writeFileSync(join(root, 'src/persona-fixtures.ts'), out);
console.log('persona fixtures synced');
