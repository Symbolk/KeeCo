// scan-ledger — regenerates the four migration ledger JSONs from the legacy
// source tree plus the reviewed manual-overrides layer.
//
// Usage:
//   node --run scripts/migrate-data/scan-ledger.ts \
//     --source /path/to/TongminLAIC-AI-Platform \
//     --out docs/migration [--stamp 2026-09-19]
//
// The source root is an explicit argument; dangerous roots (/, $HOME itself,
// system directories, this checkout, anything containing --out) are refused.
// Only *.go, go.mod, migration *.sql and targeted compose files are read.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildLedgers } from './lib/build';
import { M01A_OVERRIDES } from './manual-overrides';

export interface ScanArgs {
  readonly source: string;
  readonly out: string;
  readonly stamp?: string;
}

export function parseScanArgs(argv: readonly string[]): ScanArgs {
  let source = '';
  let out = '';
  let stamp: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) throw new Error('malformed argument list');
    if (arg === '--source') {
      source = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--out') {
      out = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--stamp') {
      stamp = argv[index + 1] ?? '';
      index += 1;
    } else if (arg.startsWith('--source=')) {
      source = arg.slice('--source='.length);
    } else if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length);
    } else {
      throw new Error(`unknown argument: ${arg ?? '(none)'}`);
    }
  }
  if (source === '' || out === '') {
    throw new Error(
      'usage: scan-ledger --source <legacy-repo-root> --out <ledger-dir> [--stamp <date>]'
    );
  }
  return stamp === undefined ? { source, out } : { source, out, stamp };
}

/** Runs the scan and writes the ledger files. Returns the process exit code. */
export async function runScan(argv: readonly string[]): Promise<number> {
  try {
    const args = parseScanArgs(argv);
    const result = buildLedgers({
      sourceRoot: args.source,
      outRoot: args.out,
      overrides: { rules: M01A_OVERRIDES },
      stamp: args.stamp
    });
    mkdirSync(args.out, { recursive: true });
    for (const file of result.files) {
      const target = path.join(args.out, `${file.scope}.json`);
      writeFileSync(target, `${JSON.stringify(file, null, 2)}\n`);
      console.log(`wrote ${target} (${file.entries.length} entries)`);
    }
    console.log(
      `summary: ${JSON.stringify(result.summary)}; counts caliber per ledger lives in each file's sourceSummary.counts`
    );
    return 0;
  } catch (error) {
    if (error instanceof Error && error.name === 'UnsafeRootError') {
      console.error(`refused: ${error.message}`);
      return 2;
    }
    console.error(error instanceof Error ? error.stack : String(error));
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  void runScan(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
