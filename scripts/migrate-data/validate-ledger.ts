// validate-ledger — checks the committed ledger JSONs against a fresh scan.
//
// Usage:
//   node --run scripts/migrate-data/validate-ledger.ts \
//     --source /path/to/TongminLAIC-AI-Platform \
//     --ledger docs/migration [--checkout .]
//
// Exits non-zero on any violation: duplicate ids, digest drift, dangling
// evidence, unexplained scan deltas, emptied scopes, unordered entries,
// hand-edited JSON, or retirement approved in this batch.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildLedgers } from './lib/build';
import { M01A_OVERRIDES } from './manual-overrides';
import {
  assertCheckoutRoot,
  validateCrossFileIds,
  validateLedgerFileJson,
  type ValidatePaths
} from './lib/validate';
import type { LedgerFile, LedgerScope } from './lib/types';

export interface ValidateArgs {
  readonly source: string;
  readonly ledger: string;
  readonly checkout: string;
}

export function parseValidateArgs(argv: readonly string[]): ValidateArgs {
  let source = '';
  let ledger = '';
  let checkout = '.';
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) throw new Error('malformed argument list');
    if (arg === '--source') {
      source = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--ledger') {
      ledger = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--checkout') {
      checkout = argv[index + 1] ?? '';
      index += 1;
    } else if (arg.startsWith('--source=')) {
      source = arg.slice('--source='.length);
    } else if (arg.startsWith('--ledger=')) {
      ledger = arg.slice('--ledger='.length);
    } else if (arg.startsWith('--checkout=')) {
      checkout = arg.slice('--checkout='.length);
    } else {
      throw new Error(`unknown argument: ${arg ?? '(none)'}`);
    }
  }
  if (source === '' || ledger === '') {
    throw new Error(
      'usage: validate-ledger --source <legacy-repo-root> --ledger <ledger-dir> [--checkout <keeco-root>]'
    );
  }
  return { source, ledger, checkout };
}

const SCOPES: readonly LedgerScope[] = [
  'tool-coverage',
  'table-coverage',
  'writer-coverage',
  'file-source-coverage'
];

export interface ValidateOptions {
  /**
   * Override set used for the rebuild. The CLI always uses the committed
   * M01A_OVERRIDES; tests may inject their own rules so a single violation
   * can be asserted without reproducibility noise.
   */
  readonly overrides?: ReadonlyArray<(typeof M01A_OVERRIDES)[number]>;
}

/** Runs validation. Returns the process exit code (0 = clean). */
export async function runValidate(
  argv: readonly string[],
  options: ValidateOptions = {}
): Promise<number> {
  try {
    const args = parseValidateArgs(argv);
    const checkoutRoot = path.resolve(args.checkout);
    assertCheckoutRoot(checkoutRoot);
    const rebuilt = buildLedgers({
      sourceRoot: args.source,
      // The ledger dir is the output side of the rebuild; safety checks
      // compare against it so --ledger inside --source is refused.
      outRoot: args.ledger,
      overrides: { rules: options.overrides ?? M01A_OVERRIDES }
    });
    const expectedByScope = new Map<LedgerScope, LedgerFile>(
      rebuilt.files.map((file) => [file.scope, file])
    );
    const paths: ValidatePaths = { checkoutRoot };
    const committed: LedgerFile[] = [];
    const violations: { code: string; message: string }[] = [];
    for (const scope of SCOPES) {
      const target = path.join(args.ledger, `${scope}.json`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(target, 'utf8'));
      } catch (error) {
        console.error(
          `${scope}: cannot read ${target}: ${error instanceof Error ? error.message : String(error)}`
        );
        return 1;
      }
      committed.push(parsed as LedgerFile);
      const expected = expectedByScope.get(scope);
      if (expected === undefined) {
        violations.push({
          code: 'SCOPE_EMPTIED',
          message: `${scope}: rebuild produced no ledger — scanner regression`
        });
        continue;
      }
      violations.push(...validateLedgerFileJson(scope, parsed, expected, paths));
    }
    violations.push(...validateCrossFileIds(committed));
    if (violations.length > 0) {
      console.error(`validate-ledger: ${violations.length} violation(s)`);
      for (const violation of violations) {
        console.error(`  [${violation.code}] ${violation.message}`);
      }
      return 1;
    }
    const total = committed.reduce((sum, file) => sum + file.entries.length, 0);
    console.log(`validate-ledger: ok (${total} entries across ${committed.length} ledgers)`);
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
  void runValidate(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
