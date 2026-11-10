import { Service, type Context } from '@keeco/cordis';
import type { PluginObject } from '@keeco/plugin-metadata';
import { PgPersonalCompanion, type PersonalCompanionRepository } from '@keeco/session';
import type { Pool } from 'pg';
import { personalCompanionContributor } from './context.js';
import {
  CompanionExecution,
  companionPolicyReader,
  type CompanionPolicyReader
} from './execution.js';
export * from './execution.js';
export { personalCompanionContributor } from './context.js';
export * from './settings.js';

/** The host enforces this ceiling in addition to ordinary resource authorization. */
import { H2H_CAPABILITIES } from '@keeco/contracts';
export { H2H_CAPABILITIES, h2hAllows } from '@keeco/contracts';
declare module '@keeco/cordis' {
  interface Context {
    h2h: H2hService;
  }
}

/** Session owns message persistence; this plugin owns the personal relationship. */
export class H2hService extends Service {
  readonly sessions: PersonalCompanionRepository;
  readonly execution: CompanionExecution;
  readonly context: ReturnType<typeof personalCompanionContributor>;
  constructor(
    ctx: Context,
    pool: Pool | null,
    workspaceId: string,
    adapter?: { sessions: PersonalCompanionRepository; policy: CompanionPolicyReader }
  ) {
    super(ctx, 'h2h');
    if (!pool && !adapter) throw new Error('companion_adapter_required');
    this.sessions = adapter?.sessions ?? new PgPersonalCompanion(pool!, workspaceId);
    this.execution = new CompanionExecution(
      this.sessions,
      adapter?.policy ??
        companionPolicyReader(async (sql, values) => {
          let parameter = 0;
          return (
            await pool!.query(
              sql.replace(/\?/g, () => '$' + ++parameter),
              values
            )
          ).rows;
        })
    );
    this.context = personalCompanionContributor(this.sessions, this.execution);
  }
  ensure(...args: Parameters<PersonalCompanionRepository['ensure']>) {
    return this.sessions.ensure(...args);
  }
  read(...args: Parameters<PersonalCompanionRepository['read']>) {
    return this.sessions.read(...args);
  }
  visit(...args: Parameters<PersonalCompanionRepository['visit']>) {
    return this.sessions.visit(...args);
  }
  isSession(...args: Parameters<PersonalCompanionRepository['isSession']>) {
    return this.sessions.isSession(...args);
  }
}
export function createH2hPlugin(pool: Pool, workspaceId: string): PluginObject {
  return {
    name: '@keeco/h2h',
    apply(ctx) {
      new H2hService(ctx, pool, workspaceId);
    },
    session: {
      capabilities: H2H_CAPABILITIES,
      plugin: {
        name: 'h2h-session',
        inject: ['sessionCapabilities'],
        apply(ctx) {
          const host = ctx.get('sessionCapabilities') as {
            register(ctx: Context, ids: readonly string[]): void;
          };
          host.register(ctx, H2H_CAPABILITIES);
        }
      }
    }
  };
}

export * from './notifications.js';
export { createCompanionWebPush } from './web-push.js';
export * from './goal-residency.js';
