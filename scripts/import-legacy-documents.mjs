// Explicit, isolated historical Document copy. Default is read-only dry-run.
// The source is never written; apply needs a reviewed dry-run plan digest.
import { loadConfig } from '../packages/config/dist/index.js';
import {
  LegacyDocumentImportError,
  importLegacyDocumentHistory
} from '../packages/document/dist/index.js';
import { createPool } from '../packages/storage/dist/index.js';

const usage = `Usage:
  node scripts/import-legacy-documents.mjs --config <yaml> --source <schema> --target <schema>
  node scripts/import-legacy-documents.mjs --config <yaml> --source <schema> --target <schema> --apply --plan-digest <hex>

Default is dry-run. Apply binds to the exact reviewed source/mapping/target-overlap plan.`;

function parse(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return { help: true };
  const known = new Set(['--config', '--source', '--target', '--apply', '--plan-digest']);
  if (argv.some((value) => value.startsWith('--') && !known.has(value))) throw new Error(usage);
  const value = (name) => {
    const index = argv.indexOf(name);
    if (index < 0) return undefined;
    if (argv.lastIndexOf(name) !== index) throw new Error(`${name} was repeated`);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) throw new Error(`${name} requires a value`);
    return next;
  };
  const config = value('--config');
  const sourceSchema = value('--source');
  const targetSchema = value('--target');
  const planDigest = value('--plan-digest');
  if (!config || !sourceSchema || !targetSchema) throw new Error(usage);
  const mode = argv.includes('--apply') ? 'apply' : 'dry-run';
  if ((mode === 'apply') !== Boolean(planDigest)) throw new Error(usage);
  return { config, sourceSchema, targetSchema, mode, planDigest };
}

try {
  const args = parse(process.argv.slice(2));
  if (args.help) {
    console.log(usage);
  } else {
    const config = await loadConfig(args.config);
    if (!config.database) throw new Error('database is not configured in the supplied YAML');
    const pool = createPool(config.database, () => {});
    try {
      const report = await importLegacyDocumentHistory(pool, {
        sourceSchema: args.sourceSchema,
        targetSchema: args.targetSchema,
        mode: args.mode,
        ...(args.planDigest ? { planDigest: args.planDigest } : {})
      });
      console.log(JSON.stringify(report, null, 2));
    } finally {
      await pool.end();
    }
  }
} catch (error) {
  const message =
    error instanceof LegacyDocumentImportError || error instanceof Error
      ? error.message
      : 'Document import failed';
  console.error(message);
  process.exitCode = 1;
}
