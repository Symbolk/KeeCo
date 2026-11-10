import type { Pool } from 'pg';
import {
  type ImportCounts,
  type ImportFieldDigests,
  type LegacyImportPlan,
  type LegacyRuleHit,
  type LegacyTableName,
  assertPlanApplyable,
  buildLegacyImportPlan
} from './legacy-import-plan.js';
import { PgLegacyImportStore } from './legacy-import-pg.js';
import { assertDistinctSchemas } from './legacy-import-schema.js';
import type { LegacyImportBatchRecord, LegacyImportStore } from './legacy-import-store.js';
import { LEGACY_IMPORT_TRANSFORM_VERSION } from './legacy-import-transform.js';

export type { ImportCounts, LegacyImportPlan, LegacyRuleHit, LegacyTableName };
export { LEGACY_IMPORT_TRANSFORM_VERSION };
export { deriveRouteProtocol, foldPricing } from './legacy-import-transform.js';
export type { LegacyPricingColumns } from './legacy-import-transform.js';
export { LegacyImportError } from './legacy-import-schema.js';
export {
  JsonDecimal,
  asRequiredTimestamptz,
  asTextArray,
  parseJsonLossless,
  stringifyJsonLossless
} from './legacy-import-values.js';
export { InMemoryLegacyImportStore } from './legacy-import-store.js';
export { PgLegacyImportStore, IMPORT_LEDGER_SQL } from './legacy-import-pg.js';
export { parseLegacyImportCliArgs, LEGACY_IMPORT_CLI_USAGE } from './legacy-import-cli.js';
export type { LegacyImportCliArgs } from './legacy-import-cli.js';

export interface LegacyImportOptions {
  readonly sourceSchema: string;
  readonly targetSchema: string;
  /** Default dry-run. Apply requires a reviewed planDigest. */
  readonly mode?: 'dry-run' | 'apply';
  readonly planDigest?: string;
  readonly ownerMarker?: string;
  /** Test-only: throw after this table is written, before commit. */
  readonly simulateFailureAfter?: LegacyTableName;
}

export interface LegacyImportReport {
  readonly mode: 'dry-run' | 'apply';
  readonly transformVersion: string;
  readonly sourceSchema: string;
  readonly targetSchema: string;
  readonly snapshotDigest: string;
  readonly planDigest: string;
  readonly capturedAt: string;
  readonly counts: {
    readonly source: ImportCounts & { readonly softDeleted: ImportCounts };
    readonly selected: ImportCounts;
    readonly written: ImportCounts;
    readonly verified: ImportCounts;
  };
  readonly rules: readonly LegacyRuleHit[];
  readonly unmappedSourceFields: readonly string[];
  readonly fieldDigests: LegacyImportPlan['fieldDigests'];
  readonly rowDigests: LegacyImportPlan['rowDigests'];
  readonly targetFieldDigests: ImportFieldDigests | null;
  readonly targetRowDigests: LegacyImportPlan['rowDigests'] | null;
  readonly mappedReconcile: boolean;
  readonly fullReconcile: boolean;
  readonly applyBlocked: boolean;
  readonly batch: LegacyImportBatchRecord | null;
}

const ZERO_COUNTS: ImportCounts = { providers: 0, models: 0, routes: 0, grants: 0 };

export async function runLegacyModelCatalogImport(
  store: LegacyImportStore,
  options: LegacyImportOptions
): Promise<LegacyImportReport> {
  assertDistinctSchemas(options.sourceSchema, options.targetSchema);
  const snapshot = await store.captureSnapshot(options.sourceSchema);
  const inventory = await store.readTargetInventory(options.targetSchema);
  const plan = buildLegacyImportPlan(snapshot, inventory, options.targetSchema);
  const mode = options.mode ?? 'dry-run';
  if (mode === 'dry-run') {
    return reportFromPlan(plan, 'dry-run', ZERO_COUNTS, ZERO_COUNTS, null, null, null);
  }
  assertPlanApplyable(plan, options.planDigest);
  const apply =
    options.simulateFailureAfter === undefined
      ? { ownerMarker: options.ownerMarker ?? 'm01b' }
      : {
          ownerMarker: options.ownerMarker ?? 'm01b',
          simulateFailureAfter: options.simulateFailureAfter
        };
  const result = await store.applyPlan(plan, apply);
  return reportFromPlan(
    plan,
    'apply',
    result.written,
    {
      providers: result.verified.providers.length,
      models: result.verified.models.length,
      routes: result.verified.routes.length,
      grants: result.verified.grants.length
    },
    result.batch,
    result.targetFieldDigests,
    result.targetRowDigests
  );
}

export async function importLegacyModelCatalog(
  pool: Pool,
  options: LegacyImportOptions
): Promise<LegacyImportReport> {
  return runLegacyModelCatalogImport(new PgLegacyImportStore(pool), options);
}

function reportFromPlan(
  plan: LegacyImportPlan,
  mode: 'dry-run' | 'apply',
  written: ImportCounts,
  verified: ImportCounts,
  batch: LegacyImportBatchRecord | null,
  targetFieldDigests: ImportFieldDigests | null,
  targetRowDigests: LegacyImportPlan['rowDigests'] | null
): LegacyImportReport {
  return {
    mode,
    transformVersion: plan.transformVersion,
    sourceSchema: plan.sourceSchema,
    targetSchema: plan.targetSchema,
    snapshotDigest: plan.snapshotDigest,
    planDigest: plan.planDigest,
    capturedAt: plan.capturedAt,
    counts: {
      source: plan.sourceCounts,
      selected: plan.selectedCounts,
      written,
      verified
    },
    rules: plan.rules,
    unmappedSourceFields: plan.unmappedSourceFields,
    fieldDigests: plan.fieldDigests,
    rowDigests: plan.rowDigests,
    targetFieldDigests,
    targetRowDigests,
    mappedReconcile: plan.mappedReconcile,
    fullReconcile: plan.fullReconcile,
    applyBlocked: plan.applyBlocked,
    batch
  };
}
