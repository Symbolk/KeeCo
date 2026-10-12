// Authorized production capacity correction. No demo execution or identity mutations.
import { readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { SecretsBox } from '@keeco/secrets';
import {
  ModelCatalogService,
  PgModelCatalogStore,
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  ModelPublicationRevisionService,
  PgModelPublicationRevisionStore
} from '@keeco/model-gateway';

const expectedRelease = 'independent-execution-620d5fd7777f';
const modelId = '01a12b5b-0d39-755a-ad54-45935a44db10';
const sessionId = '01a12b95-2464-73c5-a6a9-51b65518a4d6';
const mode = process.argv[2];
if (!['apply', 'correct-output', 'verify'].includes(mode))
  throw Error('Choose apply, correct-output or verify');
const writing = mode !== 'verify';
const manifest = JSON.parse(await readFile('/app/release-manifest.json', 'utf8'));
if (manifest.release !== expectedRelease) throw Error('Unexpected release');
const config = await loadConfig('/run/keeco-credentials/api.yaml');
if (
  new URL(config.database.connectionString).pathname !== '/tongminglaic' ||
  config.database.schema !== 'keeco'
)
  throw Error('Unexpected production database');
const pool = createPool({ ...config.database, maxConnections: 1 }, () => {});
const save = (name, data) =>
  writeFile(`/evidence/${name}.json`, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
try {
  const tenantId = config.runtime.tenantId;
  const store = new PgModelCatalogStore(pool);
  const credentials = new ProviderCredentialResolver(new SecretsBox(config.secrets));
  const policy = new TenantScopeModelAccessPolicy(store);
  const service = new ModelCatalogService(
    store,
    credentials,
    {
      discover: async () => {
        throw Error('Discovery not used');
      }
    },
    policy
  );
  await pool.query(writing ? 'BEGIN' : 'BEGIN READ ONLY');
  if (writing)
    await pool.query("SELECT pg_advisory_xact_lock(hashtext('2026-10-12-creator-capacity'))");
  const before = await store.getModel(tenantId, modelId);
  if (
    !before ||
    before.modelId !== 'sophnet/DeepSeek-Flash' ||
    before.upstreamModelId !== 'DeepSeek-Flash'
  )
    throw Error('Wrong model');
  const state = async () =>
    (await pool.query('SELECT dispatch_paused,lifecycle FROM sessions WHERE id=$1', [sessionId]))
      .rows[0];
  const paused = await state();
  if (!paused?.dispatch_paused) throw Error('Demo must remain paused');
  const oldRevisions = (
    await pool.query(
      'SELECT revision_digest,snapshot FROM model_publication_revisions WHERE catalog_id=$1 ORDER BY revision_digest',
      [modelId]
    )
  ).rows;
  let revision;
  if (writing) {
    if (
      mode === 'correct-output'
        ? before.contextLength !== 1000000 || before.maxOutputTokens !== 48000
        : before.contextLength !== null || before.maxOutputTokens !== null
    )
      throw Error('Capacity changed since investigation; inspect before applying');
    const response = await fetch('https://www.sophnet.com/api/public/model-external-info', {
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw Error('Official metadata unavailable');
    const records = [];
    const visit = (v) => {
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v === 'object') {
        if (v.modelFamily === 'DeepSeek-Flash' && v.title === 'DeepSeek-Flash') records.push(v);
        else Object.values(v).forEach(visit);
      }
    };
    visit(await response.json());
    const metadata = records[0];
    if (
      records.length !== 1 ||
      metadata.contextWindow !== '1000k' ||
      !metadata.chatParameters.some(
        (p) => p.name === 'max_tokens' && isDeepStrictEqual(p.range, [1, 48000])
      )
    )
      throw Error('Official capacity evidence changed');
    await save(mode === 'correct-output' ? 'capacity-correction-before' : 'capacity-before', {
      model: before,
      paused,
      oldRevisions,
      source: metadata,
      capturedAt: new Date().toISOString()
    });
    // Playground max_tokens is not a total output capacity guarantee (reasoning
    // may also consume output). Keep that capacity unknown; the existing
    // optimizer budget then reserves the complete known context capacity.
    await service.updateModel(
      { tenantId, userId: null, admin: true, managementScope: 'platform' },
      modelId,
      { contextLength: 1000000, maxOutputTokens: null }
    );
    const after = await store.getModel(tenantId, modelId);
    if (after.contextLength !== 1000000 || after.maxOutputTokens !== null)
      throw Error('Capacity update did not persist; rolling back');
    const unchanged = (model) => {
      const { contextLength, maxOutputTokens, updatedAt, ...rest } = model;
      return rest;
    };
    if (!isDeepStrictEqual(unchanged(before), unchanged(after)))
      throw Error('Unrelated model configuration changed');
    const revisions = new ModelPublicationRevisionService(
      store,
      policy,
      new PgModelPublicationRevisionStore(pool)
    );
    revision = await revisions.capture(
      { tenantId, userId: '01a12b3a-0e7b-715c-8bad-91c8d148edc6' },
      modelId
    );
    for (const old of oldRevisions) {
      const retained = (
        await pool.query(
          'SELECT snapshot FROM model_publication_revisions WHERE catalog_id=$1 AND revision_digest=$2',
          [modelId, old.revision_digest]
        )
      ).rows[0];
      if (!isDeepStrictEqual(retained?.snapshot, old.snapshot))
        throw Error('Historical revision changed');
    }
    if (!isDeepStrictEqual(paused, await state())) throw Error('Demo state changed');
    await pool.query('COMMIT');
  } else await pool.query('ROLLBACK');
  const final = await store.getModel(tenantId, modelId);
  if (final.contextLength !== 1000000 || final.maxOutputTokens !== null)
    throw Error('Capacity verification failed');
  const report = {
    release: manifest.release,
    modelId,
    contextLength: final.contextLength,
    maxOutputTokens: final.maxOutputTokens,
    outputReservationFallback: final.contextLength,
    physicalOutputMaximum: 'not established',
    pricingHash: hash(final.pricing),
    demoPaused: (await state()).dispatch_paused,
    historicalRevisionsUnchanged: writing ? oldRevisions.length : undefined,
    ...(revision ? { newRevision: revision.revisionDigest } : {}),
    verifiedAt: new Date().toISOString()
  };
  await save(
    mode === 'correct-output'
      ? 'capacity-corrected'
      : mode === 'apply'
        ? 'capacity-applied'
        : 'capacity-verified',
    report
  );
  console.log(JSON.stringify(report));
} catch (error) {
  await pool.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await pool.end();
}
