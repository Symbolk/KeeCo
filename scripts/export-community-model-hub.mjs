// Explicit one-way export of PUBLIC metadata only. Does not mutate the source database.
// node scripts/export-community-model-hub.mjs config/local.yaml ../community/backend/src/assets/model-hub.json
import { readFile, writeFile } from 'node:fs/promises';
import yaml from 'js-yaml';
import pg from 'pg';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';

const [configPath, destination] = process.argv.slice(2);
if (!configPath || !destination)
  throw new Error('Usage: export-community-model-hub.mjs <config> <destination>');
const config = yaml.load(await readFile(configPath, 'utf8'));
const pool = new pg.Pool({ connectionString: config.database.connectionString });
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const specs = (
      await client.query(`SELECT id, vendor_id, official_name, base_model_name, publisher,
      lifecycle_status, model_source, model_types, capabilities, modalities, context_length,
      max_output_tokens, description, builtin, open_doc_url, release_date::text,
      protocol_capabilities, created_at, updated_at FROM public.model_specs ORDER BY id`)
    ).rows;
    const sources = (
      await client.query(`SELECT model_spec_id, source_url, source_kind, checked_at::text,
      notes, supports_release_date FROM public.model_spec_sources ORDER BY model_spec_id, source_url`)
    ).rows;
    const protocols = (
      await client.query(`SELECT id, display_name, endpoint_path, sort_order, enabled
      FROM public.model_protocol_specs ORDER BY sort_order, id`)
    ).rows;
    await client.query('COMMIT');
    const references = JSON.parse(
      await readFile(join(dirname(destination), 'platform-model-references.json'), 'utf8')
    );
    const models = specs.map((row) => {
      const reference = references.models.find((item) => item.id === row.id);
      return {
        id: row.id,
        vendor: row.vendor_id,
        publisher: row.publisher,
        officialName: row.official_name,
        baseModelName: row.base_model_name,
        displayName: row.base_model_name,
        modelTypes: row.model_types,
        modelFeatures: row.capabilities,
        modalities: row.modalities,
        contextWindow: Number(row.context_length),
        maxOutputTokens: Number(row.max_output_tokens),
        modelSource: row.model_source,
        description: row.description,
        openDocUrl: row.open_doc_url,
        releaseDate: row.release_date,
        status: row.lifecycle_status,
        builtin: row.builtin,
        protocolCapabilities: row.protocol_capabilities,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        // Only previously documented API identifiers are treated as connection presets.
        modelIds: reference?.modelIds ?? [],
        defaultModelId: reference?.defaultModelId ?? '',
        aliases: reference?.aliases ?? [],
        strengths: reference?.strengths ?? [],
        pricingNote: reference?.pricingNote ?? '',
        officialPrices: [],
        sources: sources
          .filter((source) => source.model_spec_id === row.id)
          .map((source) => ({
            url: source.source_url,
            kind: source.source_kind,
            checkedAt: source.checked_at,
            notes: source.notes,
            supportsReleaseDate: source.supports_release_date
          }))
      };
    });
    // Keep references absent from the legacy catalog, without fabricating source verification.
    const missing = references.models.filter((ref) => !models.some((model) => model.id === ref.id));
    if (missing.length)
      throw new Error(
        `Reference-only models require explicit reconciliation: ${missing.map((m) => m.id).join(', ')}`
      );
    const payload = {
      schemaVersion: 'community.model-hub/v1',
      providers: references.providers,
      models,
      protocols: protocols.map((row) => ({
        id: row.id,
        displayName: row.display_name,
        endpointPath: row.endpoint_path,
        sortOrder: row.sort_order,
        enabled: row.enabled
      }))
    };
    const canonical = (value) =>
      Array.isArray(value)
        ? '[' + value.map(canonical).join(',') + ']'
        : value && typeof value === 'object'
          ? '{' +
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b, 'en'))
              .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
              .join(',') +
            '}'
          : JSON.stringify(value);
    const revision = createHash('sha256').update(canonical(payload)).digest('hex');
    await writeFile(destination, JSON.stringify({ ...payload, revision }, null, 2) + '\n');
    console.log(
      JSON.stringify({
        revision,
        models: models.length,
        sources: sources.length,
        providers: payload.providers.length,
        protocols: protocols.length
      })
    );
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
