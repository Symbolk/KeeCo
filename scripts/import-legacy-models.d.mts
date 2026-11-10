/** Type declarations for scripts/import-legacy-models.mjs (M01b ownership). */

export interface LegacyImportCliArgs {
  readonly config: string;
  readonly source: string;
  readonly target: string;
  readonly apply: boolean;
  readonly planDigest?: string;
}

/**
 * Parses argv for the isolated catalog importer. Requires --config, --source
 * and --target. Default mode is dry-run; --apply also requires --plan-digest.
 * Does not read environment variables or default to config/local.yaml.
 */
export function parseLegacyImportCliArgs(argv: string[]): LegacyImportCliArgs;
