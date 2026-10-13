// Authorized production catalog addition. No identity/key/quota mutations.
// Execute inside the tested time-pricing image with production OS credentials.
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { SecretsBox } from '@keeco/secrets';
import {
  ModelCatalogService,
  PgModelCatalogStore,
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  resolveAuthorizedModel
} from '@keeco/model-gateway';
import { MonthlyBudgetService } from '@keeco/usage';
import { newEntityId } from '@keeco/ids';

const expectedRelease = 'independent-execution-2a44944041d1';
const manifest = JSON.parse(await readFile('/app/release-manifest.json', 'utf8'));
if (manifest.release !== expectedRelease) throw Error('Tested time-pricing release required');
const config = await loadConfig('/run/keeco-credentials/api.yaml');
if (
  new URL(config.database.connectionString).pathname !== '/tongminglaic' ||
  config.database.schema !== 'keeco'
)
  throw Error('Unexpected production database');
const ready = await globalThis.fetch('http://keeco-production-api:4310/health/ready');
if (!ready.ok) throw Error('Production API is not ready');
if ((await ready.json()).release !== expectedRelease)
  throw Error('Production API must run the tested time-pricing release');
const pool = createPool({ ...config.database, maxConnections: 1 }, () => {});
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
const tenantId = config.runtime.tenantId;
const actor = { tenantId, userId: null, admin: true, managementScope: 'platform' };
const principal = { tenantId, userId: newEntityId() }; // Only an in-process access check, not an entity.
const prices = {
  currency: 'CNY',
  inputCurrency: 'CNY',
  outputCurrency: 'CNY',
  cacheCurrency: 'CNY',
  inputPer1k: '0.001',
  outputPer1k: '0.004',
  implicitCacheHitPer1k: '0.00002',
  timeOfDayPricing: {
    version: 1,
    timeZone: 'Asia/Shanghai',
    bands: [
      {
        start: '09:00',
        end: '12:00',
        prices: { inputPer1k: '0.002', outputPer1k: '0.008', implicitCacheHitPer1k: '0.00004' }
      },
      {
        start: '14:00',
        end: '18:00',
        prices: { inputPer1k: '0.002', outputPer1k: '0.008', implicitCacheHitPer1k: '0.00004' }
      }
    ]
  }
};
let committed = false;
try {
  await pool.query('BEGIN');
  await pool.query("SELECT pg_advisory_xact_lock(hashtext('2026-10-11-add-sophnet-flash'))");
  if (!(await new MonthlyBudgetService(pool).isManaged(tenantId)))
    throw Error('Durable admission pricing required');
  if (
    (await store.listModels(tenantId, {})).some(
      (model) => model.modelId === 'sophnet/DeepSeek-Flash'
    )
  )
    throw Error('Model already exists; inspect before retrying');
  const reference = await resolveAuthorizedModel(
    store,
    policy,
    principal,
    'sophnet/DeepSeek-V4-Flash-0731'
  );
  if (reference.provider.ownerUserId !== null || reference.provider.status !== 'active')
    throw Error('Unexpected provider scope');
  const grants = (await store.listGrants(tenantId)).filter(
    (grant) =>
      grant.modelCatalogId === reference.model.id && ['active', 'enabled'].includes(grant.status)
  );
  if (grants.length !== 1 || grants[0].scope !== 'tenant' || grants[0].subjectId !== tenantId)
    throw Error('Unexpected reference grants');
  await writeFile(
    '/evidence/deepseek-flash-before.json',
    JSON.stringify(
      {
        release: manifest.release,
        referenceModel: reference.model,
        referenceGrants: grants,
        providerId: reference.provider.id,
        newModelAbsent: true
      },
      null,
      2
    ),
    { mode: 0o600 }
  );
  const model = await service.createModel(actor, {
    providerId: reference.provider.id,
    modelId: 'sophnet/DeepSeek-Flash',
    upstreamModelId: 'DeepSeek-Flash',
    displayName: 'DeepSeek-Flash',
    modelVendor: 'DeepSeek',
    modelTypes: ['文本生成', '推理模型', '代码模型'],
    modelFeatures: ['Reasoning', 'Coding'],
    modelSource: 'sophnet',
    pricing: prices,
    protocol: 'openai.chat',
    status: 'enabled'
  });
  const grant = await service.createGrant(actor, {
    modelCatalogId: model.id,
    scope: 'tenant',
    subjectId: tenantId
  });
  const binding = await resolveAuthorizedModel(store, policy, principal, 'sophnet/DeepSeek-Flash');
  if (
    binding.route.upstreamModelId !== 'DeepSeek-Flash' ||
    binding.route.protocol !== 'openai.chat' ||
    JSON.stringify(binding.model.pricing) === '{}' ||
    !binding.model.pricing.timeOfDayPricing
  )
    throw Error('New model verification failed');
  await pool.query('COMMIT');
  committed = true;
  const report = {
    committed,
    release: manifest.release,
    model,
    grant,
    routeId: binding.route.id,
    createdAt: new Date().toISOString()
  };
  await writeFile('/evidence/deepseek-flash-added.json', JSON.stringify(report, null, 2), {
    mode: 0o600
  });
  console.log(JSON.stringify(report));
} finally {
  if (!committed) await pool.query('ROLLBACK');
  await pool.end();
}
