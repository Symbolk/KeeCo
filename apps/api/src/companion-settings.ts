import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import { isEntityId } from '@keeco/ids';
import { z } from 'zod';
import {
  companionSettingsSchema,
  companionSettingsUpdateSchema,
  defaultCompanionSettings,
  type CompanionSettingsRecord,
  type CompanionSettingsUpdate
} from '@keeco/contracts';
import {
  CompanionSettingsError,
  CompanionSettingsService,
  type CompanionSettingsStore
} from '@keeco/h2h';

type Query = (sql: string, values: (string | number)[]) => Promise<Record<string, unknown>[]>;

/** Storage adapters for H2H's account configuration. No new identity or execution authority. */
export class PersistentCompanionSettings implements CompanionSettingsStore {
  constructor(
    private readonly query: Query,
    private readonly policyChanged = "(settings::jsonb - 'notifications') IS DISTINCT FROM (?::jsonb - 'notifications')"
  ) {}

  static postgres(pool: Pool) {
    return new PersistentCompanionSettings(async (sql, values) => {
      let index = 0;
      return (
        await pool.query<Record<string, unknown>>(
          sql.replace(/\?/g, () => `$${++index}`),
          values
        )
      ).rows;
    });
  }

  static async sqlite(database: SqliteDatabase) {
    const recorded = await database.query(
      'SELECT version FROM keeco_schema_versions WHERE domain=?',
      ['companion-settings']
    );
    const version = Number(recorded.rows[0]?.['version'] ?? 0);
    if (version <= 1)
      await database.migrate('companion-settings', 1, [
        {
          sql: `CREATE TABLE companion_settings (
        account_id TEXT PRIMARY KEY REFERENCES identity_accounts(id),
        revision INTEGER NOT NULL CHECK(revision > 0),
        settings TEXT NOT NULL, updated_at TEXT NOT NULL
      );`
        }
      ]);
    await database.migrate('companion-settings', 2, [
      {
        sql: `CREATE TABLE companion_settings_v2 (
        account_id TEXT PRIMARY KEY REFERENCES identity_accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL CHECK(revision > 0),
        settings TEXT NOT NULL, updated_at TEXT NOT NULL
      );`
      },
      {
        sql: 'INSERT INTO companion_settings_v2 SELECT account_id, revision, settings, updated_at FROM companion_settings'
      },
      { sql: 'DROP TABLE companion_settings' },
      { sql: 'ALTER TABLE companion_settings_v2 RENAME TO companion_settings' }
    ]);
    await database.migrate('companion-execution-policy', 1, [
      { sql: 'ALTER TABLE companion_settings ADD COLUMN execution_revision INTEGER NOT NULL DEFAULT 1' },
      { sql: 'UPDATE companion_settings SET execution_revision=revision' },
      { sql: `CREATE TRIGGER companion_execution_policy_changed AFTER UPDATE OF settings ON companion_settings
        WHEN CASE WHEN json_valid(OLD.settings) AND json_valid(NEW.settings)
          THEN json_remove(OLD.settings,'$.notifications') IS NOT json_remove(NEW.settings,'$.notifications') ELSE 1 END
        BEGIN UPDATE companion_settings SET execution_revision=OLD.execution_revision+1 WHERE account_id=NEW.account_id; END` }
    ]);
    return new PersistentCompanionSettings(
      async (sql, values) => (await database.query(sql, values)).rows,
      "json_remove(settings,'$.notifications') IS NOT json_remove(?,'$.notifications')"
    );
  }

  private account(accountId: string) {
    if (!isEntityId(accountId)) throw new CompanionSettingsError('authentication_required', 401);
  }

  private decode(accountId: string, row: Record<string, unknown>): CompanionSettingsRecord {
    try {
      const revision = Number(row['revision']);
      const updatedAt = row['updated_at'];
      if (
        !Number.isSafeInteger(revision) ||
        revision <= 0 ||
        typeof updatedAt !== 'string' ||
        !Number.isFinite(Date.parse(updatedAt))
      )
        throw new Error('invalid metadata');
      return {
        accountId,
        revision,
        executionRevision: Number(row['execution_revision'] ?? revision),
        updatedAt,
        settings: companionSettingsSchema.parse(JSON.parse(String(row['settings'])))
      };
    } catch {
      throw new CompanionSettingsError('companion_settings_corrupt', 500);
    }
  }

  async read(accountId: string): Promise<CompanionSettingsRecord> {
    this.account(accountId);
    const rows = await this.query(
      'SELECT revision,execution_revision,settings,updated_at FROM companion_settings WHERE account_id=?',
      [accountId]
    );
    return rows[0]
      ? this.decode(accountId, rows[0])
      : {
          accountId,
          revision: 0,
          updatedAt: null,
          settings: defaultCompanionSettings()
        };
  }

  async save(accountId: string, body: CompanionSettingsUpdate): Promise<CompanionSettingsRecord> {
    this.account(accountId);
    const input = companionSettingsUpdateSchema.parse(body);
    // Corrupt rows cannot be silently overwritten with a default policy.
    const current = await this.read(accountId);
    if (current.revision !== input.expectedRevision)
      throw new CompanionSettingsError('companion_settings_conflict', 409);
    const revision = input.expectedRevision + 1;
    const updatedAt = new Date().toISOString();
    const settings = JSON.stringify(input.settings);
    const rows =
      input.expectedRevision === 0
        ? await this.query(
            `INSERT INTO companion_settings(account_id,revision,settings,updated_at)
         VALUES(?,?,?,?) ON CONFLICT(account_id) DO NOTHING RETURNING revision,execution_revision,settings,updated_at`,
            [accountId, revision, settings, updatedAt]
          )
        : await this.query(
            `UPDATE companion_settings SET execution_revision=execution_revision+CASE WHEN ${this.policyChanged} THEN 1 ELSE 0 END, revision=?,settings=?,updated_at=?
         WHERE account_id=? AND revision=? RETURNING revision,execution_revision,settings,updated_at`,
            [settings, revision, settings, updatedAt, accountId, input.expectedRevision]
          );
    if (!rows[0]) throw new CompanionSettingsError('companion_settings_conflict', 409);
    return this.decode(accountId, rows[0]);
  }
}

export function registerCompanionSettingsRoutes(
  app: FastifyInstance,
  options: {
    service: CompanionSettingsService;
    cloudGoalHosting?: boolean;
    accountId(request: FastifyRequest): string | undefined | Promise<string | undefined>;
  }
) {
  const handle =
    (work: (accountId: string, request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      try {
        const accountId = await options.accountId(request);
        if (!accountId || !isEntityId(accountId))
          throw new CompanionSettingsError('authentication_required', 401);
        return { ...(await work(accountId, request) as object), cloudGoalHosting: options.cloudGoalHosting ?? false };
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'invalid_request', message: '请检查考拉设置。' } });
        if (!(error instanceof CompanionSettingsError)) throw error;
        const messages: Record<string, string> = {
          authentication_required: '请先验证账号身份。',
          companion_settings_conflict: '设置已在其他位置修改，请重新读取后再保存。',
          companion_settings_corrupt: '考拉设置读取失败，原记录已保留。',
          companion_runtime_not_connected: '此宿主尚未接通考拉运行，配置未启用。',
          companion_information_denied: '所选信息来源的授权已失效。',
          companion_information_required: '请选择获准的信息来源。',
          companion_model_unavailable: '所选模型当前不可用。',
          companion_observation_unavailable: '此宿主尚未接通持续感知。',
          companion_notification_unavailable: '所选通知方式当前不可用。',
          companion_skill_unavailable: '所选首页技能或版本当前不可用。'
        };
        return reply.code(error.status).send({
          error: {
            code: error.code,
            message: messages[error.code] ?? '考拉设置暂不可用。'
          }
        });
      }
    };
  app.get(
    '/api/v1/personal-companion/settings',
    handle((accountId) => options.service.read(accountId))
  );
  app.post(
    '/api/v1/personal-companion/settings',
    handle((accountId, request) => options.service.save(accountId, request.body))
  );
}

/** Shared P2 composition: manual native execution. Future sources remain unavailable until consumed. */
export function manualCompanionRuntime(options: {
  inAppNotifications?: boolean;
  systemNotifications?(): Promise<boolean>;
  notificationFailure?(accountId: string): Promise<boolean>;
  available(accountId:string):Promise<boolean>;
  model(accountId:string,selection:import('@keeco/contracts').CompanionSettings['model']):Promise<string|null>;
}): import('@keeco/h2h').CompanionRuntimePorts {
  return {...options, information:async()=>false, observation:async()=>false, notifications:async()=>[...(options.inAppNotifications?['in-app' as const]:[]), ...(await options.systemNotifications?.()?['system' as const]:[])], skill:async()=>null};
}
