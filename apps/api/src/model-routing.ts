import { isDeepStrictEqual } from 'node:util';
import {
  migrateLocalOwnerTables,
  personalDataOwnerId,
  type PersonalDataOwner
} from '@keeco/identity/portable';
import { modelRoutingProjection } from '@keeco/plugins/model-routing';
import type { Composition, RuntimePluginControls } from '@keeco/plugins/composition';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Context } from '@keeco/cordis';
import type { SqliteDatabase } from '@keeco/storage';
import type { Pool } from 'pg';
import type { CatalogActor, ModelView } from '@keeco/model-gateway';
import { modelSelectionPlugin } from '@keeco/harness';
import { modelRoutingSettingsSchema } from '@keeco/contracts';
import {
  createModelRoutingPlugin,
  type ModelRoutingStore,
  type RetainedModelRoute,
  type ModelSelectionRequest
} from '@keeco/execution-plane';

/** Storage adapters contain only preferences/receipts; the catalog and admission own grants. */
export async function modelRoutingStore(
  db: { sqlite: SqliteDatabase } | { pool: Pool }
): Promise<ModelRoutingStore> {
  if ('sqlite' in db)
    await db.sqlite.migrate('model-routing', 1, [
      {
        sql: `
    CREATE TABLE account_model_routing(account_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,settings TEXT NOT NULL);
    CREATE TABLE model_routing_receipts(account_id TEXT NOT NULL,command_key TEXT NOT NULL,facts TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(account_id,command_key));`,
        script: true
      }
    ]);
  if ('sqlite' in db)
    await migrateLocalOwnerTables(db.sqlite, 'model_routing', [
      { table: 'account_model_routing', legacyColumn: 'account_id', ownerColumn: 'owner_id' },
      { table: 'model_routing_receipts', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
  const query = async (sql: string, params: (string | number)[]) =>
    'sqlite' in db
      ? (
          await db.sqlite.query(
            sql.replace(/\baccount_id\b/g, 'owner_id').replace(/\$\d+/g, '?'),
            params
          )
        ).rows
      : ((await db.pool.query(sql, params)).rows as Record<string, unknown>[]);
  const read = async (account: string) => {
    const rows = await query('SELECT settings FROM account_model_routing WHERE account_id=$1', [
      account
    ]);
    return modelRoutingSettingsSchema.parse(rows[0] ? JSON.parse(String(rows[0]['settings'])) : {});
  };
  const find = async (account: string, key: string) => {
    const rows = await query(
      'SELECT facts FROM model_routing_receipts WHERE account_id=$1 AND command_key=$2',
      [account, key]
    );
    return rows[0] ? (JSON.parse(String(rows[0]['facts'])) as RetainedModelRoute) : null;
  };
  return {
    read,
    find,
    ...('sqlite' in db
      ? {
          async legacyDigestSubjects(ownerId: string) {
            return (
              await db.sqlite.query(
                'SELECT account_id FROM host_owner_legacy_accounts WHERE owner_id=?',
                [ownerId]
              )
            ).rows.map((row) => String(row.account_id));
          }
        }
      : {}),
    async save(account, input) {
      const next = { ...modelRoutingSettingsSchema.parse(input), revision: input.revision + 1 };
      const result =
        input.revision === 0
          ? await query(
              'INSERT INTO account_model_routing VALUES($1,$2,$3) ON CONFLICT(account_id) DO NOTHING RETURNING account_id',
              [account, next.revision, JSON.stringify(next)]
            )
          : await query(
              'UPDATE account_model_routing SET revision=$1,settings=$2 WHERE account_id=$3 AND revision=$4 RETURNING account_id',
              [next.revision, JSON.stringify(next), account, input.revision]
            );
      if (!result.length) throw new Error('model_routing_settings_conflict');
      return next;
    },
    async retain(account, key, value) {
      await query(
        'INSERT INTO model_routing_receipts VALUES($1,$2,$3,$4) ON CONFLICT(account_id,command_key) DO NOTHING',
        [account, key, JSON.stringify(value), value.createdAt]
      );
      return (await find(account, key))!;
    },
    async recent(account) {
      return (
        await query(
          'SELECT facts FROM model_routing_receipts WHERE account_id=$1 ORDER BY created_at DESC LIMIT 30',
          [account]
        )
      ).map((r) => JSON.parse(String(r['facts'])) as RetainedModelRoute);
    }
  };
}

// A device resource ID belongs to its remote catalog. Only the scoped locator
// pins this connection, device generation and resource at personal-local dispatch.
function routingKey(model: ModelView) {
  return model.modelId.startsWith('connected/') &&
    (model.modelOrigin === 'cloud-enterprise' || model.modelOrigin === 'cloud-personal')
    ? model.modelId
    : model.id;
}

function routingModelName(model: ModelView) {
  return model.name || model.upstreamModelId || model.modelId;
}
function resolveDefault(rows: ModelView[], identifier: string | null) {
  const exact = rows.find((row) => routingKey(row) === identifier);
  if (exact) return exact;
  const matches = rows.filter((row) => row.modelId === identifier);
  return matches.length === 1 ? matches[0] : undefined;
}

function comparablePrice(r: ModelView, baseCurrency: unknown) {
  const p = r.pricing;
  if (
    !p ||
    typeof baseCurrency !== 'string' ||
    p['currency'] !== baseCurrency ||
    p['priceTiers'] ||
    p['inferencePricing'] ||
    (p['inputCurrency'] && p['inputCurrency'] !== baseCurrency) ||
    (p['outputCurrency'] && p['outputCurrency'] !== baseCurrency)
  )
    return undefined;
  const value = (v: unknown) =>
    (typeof v === 'number' || typeof v === 'string') && /^\d+(?:\.\d+)?$/.test(String(v))
      ? Number(v) * 1_000_000_000
      : NaN;
  const input = value(p['inputPer1k']),
    output = value(p['outputPer1k']);
  return Number.isFinite(input) && Number.isFinite(output) ? { input, output } : undefined;
}

export async function mountModelRouting(options: {
  controls?: RuntimePluginControls;
  composition: Pick<Composition, 'mount'>;
  app: FastifyInstance;
  context: Context;
  store: ModelRoutingStore;
  actor(request: FastifyRequest): Promise<CatalogActor & PersonalDataOwner>;
  executionActor(request: ModelSelectionRequest): Promise<CatalogActor & PersonalDataOwner>;
  models(actor: CatalogActor): Promise<ModelView[]>;
  defaultModel(actor: CatalogActor): Promise<{ effectiveModelId: string | null }>;
}) {
  const { app, store } = options;
  if (!options.context.get('modelSelection')) await options.context.plugin(modelSelectionPlugin);
  const plugin = createModelRoutingPlugin({
    store,
    account: async (request) => personalDataOwnerId(await options.executionActor(request)),
    candidates: async (request, settings) => {
      const actor = await options.executionActor(request);
      const [rows, baseline] = await Promise.all([
        options.models(actor),
        options.defaultModel(actor)
      ]);
      const identifier =
        request.explicitKey && request.explicitKey !== 'auto'
          ? request.explicitKey
          : baseline.effectiveModelId;
      const primary = resolveDefault(rows, identifier);
      if (!primary) throw new Error('model_routing_default_unavailable');
      return {
        role: request.role,
        defaultKey: routingKey(primary),
        modelNames: new Map(rows.map((row) => [routingKey(row), routingModelName(row)])),
        ...(typeof primary.pricing?.['currency'] === 'string'
          ? { currency: primary.pricing['currency'] }
          : {}),
        inputEstimateMethod: 'utf8-bytes',
        allowUnknownDefaultCapacity: true,
        inputTokens: Math.max(1, Buffer.byteLength(request.prompt, 'utf8')),
        // Cost compares a common estimated response. Ordered selection only needs
        // room to start the response; dispatch enforces actual generation limits.
        outputTokens:
          settings.strategy === 'priority' ? 1 : Math.min(4096, primary.maxOutputTokens ?? 4096),
        requiredCapabilities: primary.modelFeatures,
        minimumSavingsRatio: settings.minimumSavingsRatio,
        candidates: rows
          .filter(
            (row) =>
              row === primary ||
              (settings.candidates.includes(routingKey(row)) &&
                (!request.requireMatchingParameterProfile ||
                  isDeepStrictEqual(row.protocolCapabilities, primary.protocolCapabilities)))
          )
          .map((row) => {
            const pricing = comparablePrice(row, primary.pricing?.['currency']);
            return {
              key: routingKey(row),
              capabilities: row.modelFeatures,
              contextWindowTokens: row.contextLength,
              maxOutputTokens: row.maxOutputTokens,
              ...(pricing ? { price: pricing } : {})
            };
          })
      };
    }
  });
  await options.composition.mount({
    name: '@keeco/plugins/model-routing',
    plugin: options.controls?.wrap('keeco.model-routing', plugin) ?? plugin,
    projection: modelRoutingProjection
  });
  const handle =
    (
      work: (actor: CatalogActor & PersonalDataOwner, request: FastifyRequest) => Promise<unknown>
    ) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      try {
        const actor = await options.actor(request);
        if (!options.context.get('modelRouting')?.available)
          return reply
            .code(503)
            .send({ error: { code: 'model_routing_unavailable', message: '模型路由暂不可用。' } });
        return await work(actor, request);
      } catch (error) {
        const code = error instanceof Error ? error.message : 'model_routing_unavailable';
        return reply
          .code(code === 'authentication_required' ? 401 : 409)
          .send({ error: { code, message: '模型路由设置或授权已变化，请刷新后重试。' } });
      }
    };
  const view = async (actor: CatalogActor & PersonalDataOwner) => {
    const [settings, recent, models, baseline] = await Promise.all([
      store.read(personalDataOwnerId(actor)),
      store.recent(personalDataOwnerId(actor)),
      options.models(actor),
      options.defaultModel(actor)
    ]);
    const primary = resolveDefault(models, baseline.effectiveModelId);
    return {
      settings,
      recent,
      defaultKey: primary ? routingKey(primary) : null,
      models: models.map((model) => ({
        value: routingKey(model),
        label: routingModelName(model),
        provider: model.providerName,
        modelOrigin: model.modelOrigin,
        capacityKnown: Boolean(model.contextLength && model.maxOutputTokens),
        comparablePrice: Boolean(
          primary &&
          comparablePrice(primary, primary.pricing?.['currency']) &&
          comparablePrice(model, primary.pricing?.['currency'])
        ),
        missingFeatures:
          primary?.modelFeatures.filter((feature) => !model.modelFeatures.includes(feature)) ?? []
      }))
    };
  };
  app.get('/api/self/v1/models/routing', handle(view));
  app.get(
    '/api/self/v1/models/routing/records',
    handle(async (actor) => ({ records: await store.recent(personalDataOwnerId(actor)) }))
  );
  app.post(
    '/api/self/v1/models/routing',
    handle(async (actor, request) => {
      const input = modelRoutingSettingsSchema.parse(request.body);
      const owner = personalDataOwnerId(actor);
      const [models, stored] = await Promise.all([options.models(actor), store.read(owner)]);
      // A retired candidate is inert at dispatch. Preserve an existing entry
      // when saving preferences without accepting new unauthorized identifiers.
      if (
        input.candidates.some(
          (key) => !stored.candidates.includes(key) && !models.some((m) => routingKey(m) === key)
        )
      )
        throw new Error('model_not_authorized');
      if (input.mode !== 'off' && !input.candidates.length)
        throw new Error('model_routing_candidates_required');
      if (input.mode !== 'off') {
        const baseline = await options.defaultModel(actor);
        if (!resolveDefault(models, baseline.effectiveModelId))
          throw new Error('model_routing_default_unavailable');
      }
      if (!options.context.get('modelRouting')?.available)
        throw new Error('model_routing_unavailable');
      await store.save(owner, input);
      return view(actor);
    })
  );
  return {
    select: (request: ModelSelectionRequest, signal: AbortSignal) =>
      options.context.get('modelRouting')?.select(request, signal) ?? Promise.resolve(null)
  };
}
