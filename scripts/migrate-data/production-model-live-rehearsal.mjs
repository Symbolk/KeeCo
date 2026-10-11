import { randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import { loadConfig } from '../../packages/config/dist/index.js';
import { createPool, migrate } from '../../packages/storage/dist/index.js';
import { migrateProductionIdentity } from '../../packages/identity/dist/production-migration.js';
import { importProductionModelCatalog } from '../../packages/model-gateway/dist/catalog/production-import.js';
import { importLegacyGatewayKeys } from '../../packages/model-gateway/dist/access/legacy-import.js';
import { importLegacyMonthlyQuotas } from '../../packages/usage/dist/legacy-quota-import.js';
import {
  PgModelCatalogStore,
  TenantScopeModelAccessPolicy,
  ProviderCredentialResolver,
  GatewayKeyService,
  PgGatewayApiKeyStore
} from '../../packages/model-gateway/dist/index.js';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import {
  PgUsageStore,
  PgUsageOutboxStore,
  UsageMeter,
  ResilientUsageStore
} from '../../packages/usage/dist/index.js';
import { QuotaGuard, createInMemoryRateWindows } from '../../packages/quota/dist/index.js';
import { createGovernedNativeModelCall } from '../../packages/execution-plane/dist/model-operation-governance.js';

const [configPath, privateDirectory, reportPath] = process.argv.slice(2);
if (!configPath || !privateDirectory || !reportPath)
  throw new Error('CONFIG PRIVATE_DIRECTORY REPORT required');
const config = await loadConfig(configPath);
const databaseName = new URL(config.database.connectionString).pathname.slice(1);
if (!/^keeco_prod_rehearsal_\d{8}$/.test(databaseName))
  throw new Error('Disposable rehearsal database required');
const apiSecurity = yaml.load(
  await readFile(resolve(privateDirectory, 'api-security.yaml'), 'utf8')
);
const gatewaySecurity = yaml.load(
  await readFile(resolve(privateDirectory, 'gateway-security.yaml'), 'utf8')
);
if (!apiSecurity.encryption_key || !gatewaySecurity.gateway_key)
  throw new Error('Private key material unavailable');
const box = new SecretsBox({ masterKey: apiSecurity.encryption_key });
const legacyPepper = Buffer.from(gatewaySecurity.gateway_key, 'utf8');
const schema = `model_live_${randomBytes(8).toString('hex')}`;
const pool = createPool({ ...config.database, schema, maxConnections: 4 }, () => {});
const report = {
  schema,
  databaseName,
  cleanup: false,
  passed: false,
  providerCredentials: 0,
  calls: [],
  meteringErrors: 0
};
let keys;
try {
  await migrate(pool, resolve('migrations'), schema);
  await migrateProductionIdentity(pool, { sourceSchema: 'public', apply: true });
  await importProductionModelCatalog(pool, { sourceSchema: 'public', apply: true });
  await importLegacyMonthlyQuotas(pool, { sourceSchema: 'public', apply: true });
  await importLegacyGatewayKeys(pool, { sourceSchema: 'public', legacyPepper, apply: true });
  keys = new GatewayKeyService(new PgGatewayApiKeyStore(pool), { legacyPepper });
  const store = new PgModelCatalogStore(pool);
  const credentials = new ProviderCredentialResolver(box);
  const policy = new TenantScopeModelAccessPolicy(store);
  for (const row of (await pool.query('SELECT id,credential_ref FROM model_providers')).rows) {
    credentials.resolve({ id: row.id, credentialRef: row.credential_ref });
    report.providerCredentials++;
  }
  const ledger = new PgUsageStore(pool);
  const meter = new UsageMeter(
    new ResilientUsageStore(ledger, new PgUsageOutboxStore(pool)),
    null,
    ledger.monthlyBudget
  );
  const native = createGovernedNativeModelCall({
    store,
    policy,
    credentials,
    quotaGuard: new QuotaGuard(createInMemoryRateWindows()),
    usageMeter: meter,
    traceSink: null,
    onError: () => {
      report.meteringErrors++;
    }
  });
  for (const [modelIdentifier, protocol] of [
    ['sophnet/gpt-5.3-codex', 'openai.responses'],
    ['sophnet/claude-sonnet-4-6', 'anthropic.messages']
  ]) {
    for (const purpose of ['general', 'coding_agent']) {
      const candidates = (
        await pool.query(
          `SELECT s.token_ciphertext FROM public.gateway_api_keys s
        JOIN gateway_key_migration_map km ON km.source_schema='public' AND km.legacy_key_id=s.id
        JOIN gateway_api_keys k ON k.id=km.gateway_key_id JOIN identity_users u ON u.id=k.user_id
        JOIN models m ON m.tenant_id=k.tenant_id AND m.model_id=$1
        WHERE NOT s.deleted AND s.status='active' AND s.purpose=$2 AND s.token_ciphertext IS NOT NULL AND s.token_ciphertext<>''
        AND u.status='active' AND (k.expires_at IS NULL OR k.expires_at>now()) ORDER BY s.id LIMIT 1`,
          [modelIdentifier, purpose]
        )
      ).rows;
      if (!candidates.length) throw new Error('No eligible original key for live rehearsal');
      const token = box.decrypt(candidates[0].token_ciphertext);
      const key = await keys.verify(token);
      await keys.verify(token);
      const shape = {
        type: 'object',
        properties: { value: { type: 'integer' } },
        required: ['value'],
        additionalProperties: false
      };
      const prompt =
        'This is an isolated migration check. Call migration_probe with value 7. It has no side effects.';
      const anthropic = protocol === 'anthropic.messages';
      const initial = anthropic
        ? {
            model: modelIdentifier,
            max_tokens: 256,
            thinking: { type: 'disabled' },
            messages: [{ role: 'user', content: prompt }],
            tools: [
              {
                name: 'migration_probe',
                description: 'Return the supplied test value',
                input_schema: shape
              }
            ],
            tool_choice: { type: 'tool', name: 'migration_probe' }
          }
        : {
            model: modelIdentifier,
            max_output_tokens: 256,
            input: prompt,
            tools: [
              {
                type: 'function',
                name: 'migration_probe',
                description: 'Return the supplied test value',
                parameters: shape,
                strict: true
              }
            ],
            tool_choice: { type: 'function', name: 'migration_probe' }
          };
      const first = await native({
        tenantId: key.tenantId,
        userId: key.userId,
        modelIdentifier,
        request: { protocol, body: initial, signal: AbortSignal.timeout(90000) }
      });
      const firstText = await new Response(first.body).text();
      const firstBody = JSON.parse(firstText);
      const tool = anthropic
        ? firstBody.content?.find(
            (item) => item.type === 'tool_use' && item.name === 'migration_probe'
          )
        : firstBody.output?.find(
            (item) => item.type === 'function_call' && item.name === 'migration_probe'
          );
      if (!tool || (anthropic ? tool.input.value : JSON.parse(tool.arguments).value) !== 7)
        throw new Error('Live tool call did not match the bounded test');
      const followup = anthropic
        ? {
            ...initial,
            stream: true,
            tool_choice: { type: 'auto' },
            messages: [
              ...initial.messages,
              { role: 'assistant', content: firstBody.content },
              {
                role: 'user',
                content: [{ type: 'tool_result', tool_use_id: tool.id, content: '7' }]
              }
            ]
          }
        : {
            ...initial,
            stream: true,
            tool_choice: 'none',
            input: [
              { role: 'user', content: prompt },
              ...firstBody.output,
              { type: 'function_call_output', call_id: tool.call_id, output: '7' }
            ]
          };
      const second = await native({
        tenantId: key.tenantId,
        userId: key.userId,
        modelIdentifier,
        request: { protocol, body: followup, signal: AbortSignal.timeout(90000) }
      });
      const streamed = await new Response(second.body).text();
      const terminal = anthropic
        ? streamed.includes('message_stop')
        : streamed.includes('response.completed');
      if (!terminal) throw new Error('Live stream did not complete');
      report.calls.push({
        model: modelIdentifier,
        purpose,
        originalTokenVerifiedTwice: true,
        toolCall: true,
        streamCompleted: terminal,
        firstStatus: first.status,
        secondStatus: second.status
      });
      await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    }
  }
  report.billing = (
    await pool.query(`SELECT
    (SELECT count(*)::int FROM usage_events) AS receipts,
    (SELECT count(*)::int FROM usage_events WHERE cost_decimal IS NULL) AS unpriced,
    (SELECT count(*)::int FROM monthly_quota_reservations WHERE state='settled') AS settled,
    (SELECT count(*)::int FROM monthly_quota_reservations WHERE state<>'settled') AS unresolved,
    (SELECT count(*)::int FROM usage_outbox) AS pending`)
  ).rows[0];
  report.passed =
    report.calls.length === 4 &&
    report.billing.receipts === 8 &&
    report.billing.settled === 8 &&
    report.billing.unpriced === 0 &&
    report.billing.unresolved === 0 &&
    report.billing.pending === 0 &&
    report.meteringErrors === 0;
} catch (error) {
  // Never emit upstream bodies, credentials, database details or user identifiers.
  report.error = {
    code: error.code ?? error.name,
    message: error.code ? 'Live rehearsal failed' : error.message
  };
} finally {
  keys?.close();
  await keys?.drain();
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    report.cleanup = true;
  } finally {
    await pool.end();
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  }
}
console.log(JSON.stringify(report));
if (!report.passed) process.exitCode = 1;
