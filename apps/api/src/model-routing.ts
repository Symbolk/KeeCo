import {
  migrateLocalOwnerTables,
  personalDataOwnerId,
  type PersonalDataOwner
} from '@keeco/identity/portable';
import { modelRoutingProjection } from '@keeco/plugins/builtin/model-routing';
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
      const identifier = request.explicitKey ?? baseline.effectiveModelId;
      const primary = rows.find((r) => r.id === identifier || r.modelId === identifier);
      if (!primary?.contextLength || !primary.maxOutputTokens)
        throw new Error('model_routing_capacity_unknown');
      const price = (r: ModelView) => {
        const p = r.pricing;
        const baseCurrency = primary.pricing?.['currency'];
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
      };
      return {
        role: request.role,
        defaultKey: primary.id,
        inputTokens: Math.max(1, Buffer.byteLength(request.prompt, 'utf8')),
        outputTokens: Math.min(4096, primary.maxOutputTokens),
        requiredCapabilities: primary.modelFeatures,
        minimumSavingsRatio: settings.minimumSavingsRatio,
        candidates: rows
          .filter(
            (r) =>
              (r.id === primary.id || settings.candidates.includes(r.id)) &&
              JSON.stringify(r.protocolCapabilities) ===
                JSON.stringify(primary.protocolCapabilities) &&
              (r.contextLength ?? 0) >= primary.contextLength! &&
              (r.maxOutputTokens ?? 0) >= primary.maxOutputTokens!
          )
          .map((r) => ({
            key: r.id,
            capabilities: r.modelFeatures,
            contextWindowTokens: r.contextLength!,
            maxOutputTokens: r.maxOutputTokens!,
            ...(price(r) ? { price: price(r)! } : {})
          }))
      };
    }
  });
  await options.composition.mount({
    name: '@keeco/plugins/builtin/model-routing',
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
  const view = async (actor: CatalogActor & PersonalDataOwner) => ({
    settings: await store.read(personalDataOwnerId(actor)),
    recent: await store.recent(personalDataOwnerId(actor)),
    models: (await options.models(actor)).map((m) => ({
      value: m.id,
      label: m.name || m.modelId,
      disabled: !m.contextLength || !m.maxOutputTokens
    }))
  });
  app.get('/api/self/v1/models/routing', handle(view));
  app.post(
    '/api/self/v1/models/routing',
    handle(async (actor, request) => {
      const input = modelRoutingSettingsSchema.parse(request.body);
      const models = await options.models(actor);
      if (input.candidates.some((key) => !models.some((m) => m.id === key)))
        throw new Error('model_not_authorized');
      if (input.mode !== 'off' && !input.candidates.length)
        throw new Error('model_routing_candidates_required');
      if (input.mode !== 'off') {
        const baseline = await options.defaultModel(actor);
        const model = models.find(
          (m) => m.id === baseline.effectiveModelId || m.modelId === baseline.effectiveModelId
        );
        if (!model?.contextLength || !model.maxOutputTokens)
          throw new Error('model_routing_capacity_unknown');
      }
      if (!options.context.get('modelRouting')?.available)
        throw new Error('model_routing_unavailable');
      await store.save(personalDataOwnerId(actor), input);
      return view(actor);
    })
  );
  return {
    select: (request: ModelSelectionRequest, signal: AbortSignal) =>
      options.context.get('modelRouting')?.select(request, signal) ?? Promise.resolve(null)
  };
}
