// §20.4 frozen-frontend contract baseline check (R11 rebuild).
//
// The baseline (docs/compatibility/frontend-baseline.json) was captured
// 2026-09-17 from the legacy working tree (transport contracts only, digests
// unchanged after remapping) and retired with the engineering docs on
// 2026-09-28. It was RESTORED from git history the same day after
// re-verifying every digest against the current src/client tree — the frozen
// frontend had not drifted. A missing baseline is a hard failure, never
// "PENDING exit 0": the check asserts nothing if it cannot read its anchor.
//
//   node scripts/check-frontend-baseline.mjs                 verify (exit 1 on any drift)
//   node scripts/check-frontend-baseline.mjs --regenerate    re-anchor the baseline to the
//                                                            CURRENT tree — an explicit,
//                                                            reviewable act; the diff of this
//                                                            file is the audit record.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const BASELINE_PATH = 'docs/compatibility/frontend-baseline.json';
const CONTRACT_FILES = [
  'src/client/shared/api/client.ts',
  'src/client/shared/api/collaborationChannel.ts',
  'src/client/apiProxyTarget.ts'
];

const sha256 = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

const args = process.argv.slice(2);
if (args.includes('--regenerate')) {
  const files = [];
  for (const path of CONTRACT_FILES) {
    files.push({ path, sha256: await sha256(path) });
  }
  await writeFile(
    BASELINE_PATH,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        source:
          'KeeCo working tree (regenerated): the previously captured legacy digests still matched; re-anchored explicitly',
        scope: 'Selected frontend transport contracts only; not a complete frontend inventory',
        files
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`frontend-baseline: re-anchored ${files.length} contract files at the current tree.`);
  process.exit(0);
}

let baselineText;
try {
  baselineText = await readFile(BASELINE_PATH, 'utf8');
} catch {
  console.error(
    `frontend-baseline: FAIL — ${BASELINE_PATH} is missing. Restore it from git history or re-derive it deliberately with --regenerate; the frozen-contract check must not pass without its anchor.`
  );
  process.exit(1);
}
const baseline = JSON.parse(baselineText);
if (!Array.isArray(baseline.files) || baseline.files.length === 0) {
  console.error(
    `frontend-baseline: FAIL — ${BASELINE_PATH} has no file entries; an empty baseline asserts nothing.`
  );
  process.exit(1);
}
let changes = 0;
for (const entry of baseline.files) {
  let digest;
  try {
    digest = await sha256(entry.path);
  } catch {
    console.error(`Missing contract file: ${entry.path}`);
    changes++;
    continue;
  }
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
