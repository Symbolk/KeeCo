import type { Plugin } from '@keeco/cordis';
import type { AutomationActor } from '@keeco/automation';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isEntityId, newEntityId } from '@keeco/ids';
import {
  subscriptionPlanChoice,
  knowledgePlanSelection,
  subscriptionPlanFields,
  subscriptionPlanSchema,
  type SubscriptionPlan
} from '@keeco/contracts';
import type { SqliteDatabase, SqliteValue } from '@keeco/storage';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LocalActor } from './app-core.js';
import type { LocalPluginAdmission } from './local-plugin-authority.js';

type Settings = { configuration: Record<string, string>; networkHosts: string[] };
function failure(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode, applicationPublicMessage: message });
}
const sourceCatalog = z
  .array(z.object({ name: z.string().min(1).max(100), listing: z.url() }))
  .min(1)
  .max(12);
function readPlan(row: Record<string, SqliteValue>): SubscriptionPlan {
  return subscriptionPlanSchema.parse({ ...row, sources: JSON.parse(String(row.sources)) });
}
const columns = 'id,name,sources,focus,version';

export class KnowledgeSubscriptionPlans {
  constructor(
    private db: SqliteDatabase,
    private settings: Settings,
    private plugin: LocalPluginAdmission
  ) {}

  async initialize() {
    await this.db.migrate('knowledge-subscription-plans', 1, [
      {
        sql: `CREATE TABLE knowledge_subscription_plans (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, sources TEXT NOT NULL,
        focus TEXT NOT NULL, version INTEGER NOT NULL, UNIQUE(owner_id,name)
      )`
      }
    ]);
  }

  private async sources() {
    const { configuration: c, networkHosts } = this.settings;
    try {
      const path = c.sourcesPath ?? join(c.crawlerRoot!, 'tech_news', 'sources.json');
      const bytes = await readFile(path);
      if (c.sourcesPath && createHash('sha256').update(bytes).digest('hex') !== c.sourcesSha256)
        throw Error('sources_changed');
      const sources = sourceCatalog.parse(
        JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
      );
      return sources
        .filter((s) => networkHosts.includes(new URL(s.listing).hostname))
        .map((s) => s.name);
    } catch {
      throw failure('订阅来源无法读取，请检查本机知识订阅配置后重试。', 503);
    }
  }

  private async admitted<T>(actor: LocalActor, task: () => Promise<T>) {
    const principal = {
      tenantId: actor.tenantId,
      subjectId: actor.userId,
      subjectKind: 'user' as const
    };
    const binding = await this.plugin.resolve(principal);
    if (!binding) throw failure('请先启用知识订阅插件。', 409);
    return this.plugin.withCommit(principal, binding, task);
  }

  list(actor: LocalActor) {
    return this.admitted(actor, async () => ({
      sources: await this.sources(),
      plans: (
        await this.db.query(
          `SELECT ${columns} FROM knowledge_subscription_plans WHERE owner_id=? ORDER BY name,id`,
          [actor.ownerId]
        )
      ).rows.map(readPlan)
    }));
  }

  async automationChoices(actor: LocalActor) {
    const principal = {
      tenantId: actor.tenantId,
      subjectId: actor.userId,
      subjectKind: 'user' as const
    };
    const binding = await this.plugin.resolve(principal);
    if (!binding) return [];
    return this.plugin.withCommit(principal, binding, async () => {
      const { rows } = await this.db.query(
        'SELECT id,name FROM knowledge_subscription_plans WHERE owner_id=? ORDER BY name,id',
        [actor.ownerId]
      );
      return rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        selection: knowledgePlanSelection(String(row.id))
      }));
    });
  }

  private async checkSources(names: string[]) {
    const available = await this.sources();
    if (!names.every((name) => available.includes(name)))
      throw failure('所选数据源已不可用，请重新选择。', 409);
  }

  save(actor: LocalActor, body: unknown, planId?: string) {
    return this.admitted(actor, async () => {
      const parsed = subscriptionPlanFields
        .extend({ version: z.number().int().positive().optional() })
        .safeParse(body);
      const update = planId !== undefined;
      if (
        !parsed.success ||
        update !== (parsed.data.version !== undefined) ||
        (update && !isEntityId(planId))
      )
        throw failure('请检查方案名称、数据源和关注点。', 400);
      const { name, sources, focus } = parsed.data;
      await this.checkSources(sources);
      const params = [name, JSON.stringify(sources), focus, actor.ownerId];
      const result = update
        ? await this.db.query(
            `UPDATE OR IGNORE knowledge_subscription_plans SET name=?,sources=?,focus=?,version=version+1 WHERE owner_id=? AND id=? AND version=? RETURNING ${columns}`,
            [...params, planId, parsed.data.version!]
          )
        : await this.db.query(
            `INSERT INTO knowledge_subscription_plans(name,sources,focus,owner_id,id,version) VALUES(?,?,?,?,?,1) ON CONFLICT(owner_id,name) DO NOTHING RETURNING ${columns}`,
            [...params, newEntityId()]
          );
      if (!result.rows[0])
        throw failure(
          update
            ? '方案已更改或名称已被使用，请重新打开后保存。'
            : '方案名称已被使用，请换一个名称。',
          409
        );
      return readPlan(result.rows[0]);
    });
  }

  async sessionConfig(actor: LocalActor, config: unknown) {
    const choice = subscriptionPlanChoice.safeParse(config);
    if (!choice.success) throw Error('请选择有效的订阅方案。');
    if (!choice.data.planId) return {};
    const planId = choice.data.planId;
    return this.admitted(actor, async () => {
      const row = (
        await this.db.query(
          `SELECT ${columns} FROM knowledge_subscription_plans WHERE owner_id=? AND id=?`,
          [actor.ownerId, planId]
        )
      ).rows[0];
      if (!row) throw Error('订阅方案已不可用，请重新选择。');
      const plan = readPlan(row);
      await this.checkSources(plan.sources);
      return { plan };
    });
  }
}

export function knowledgeAutomationResources(
  plans: KnowledgeSubscriptionPlans,
  current: () => Promise<LocalActor | null>
): Plugin.Object {
  return {
    name: 'knowledge-subscription-automation-resources',
    inject: ['knowledge-subscription', 'automation'],
    apply(ctx) {
      ctx.automation.registerResourceProvider({
        key: 'knowledge-subscription',
        async list(actor: AutomationActor) {
          const owner = await current();
          return owner?.tenantId === actor.tenantId && owner.userId === actor.userId
            ? plans.automationChoices(owner)
            : [];
        }
      });
    }
  };
}

export function registerKnowledgePlanRoutes(
  app: FastifyInstance,
  plans: KnowledgeSubscriptionPlans
) {
  const owner = (actor: LocalActor | null) => {
    if (!actor) throw failure('请先登录。', 401);
    return actor;
  };
  app.get('/api/v1/knowledge-subscription/plans', (request) =>
    plans.list(owner(request.localActor))
  );
  app.post('/api/v1/knowledge-subscription/plans', (request) =>
    plans.save(owner(request.localActor), request.body)
  );
  app.post<{ Params: { id: string } }>(
    '/api/v1/knowledge-subscription/plans/:id/update',
    (request) => plans.save(owner(request.localActor), request.body, request.params.id)
  );
}
