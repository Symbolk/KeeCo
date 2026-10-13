import { Service, type Context, type Plugin } from '@keeco/cordis';
import { PgPersonalCompanion } from '@keeco/session';
import type { Pool } from 'pg';
import { personalCompanionContributor } from './context.js';
export { personalCompanionContributor } from './context.js';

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
  readonly sessions: PgPersonalCompanion;
  readonly context: ReturnType<typeof personalCompanionContributor>;
  constructor(ctx: Context, pool: Pool, workspaceId: string) {
    super(ctx, 'h2h');
    this.sessions = new PgPersonalCompanion(pool, workspaceId);
    this.context = personalCompanionContributor(pool);
  }
  ensure(...args: Parameters<PgPersonalCompanion['ensure']>) {
    return this.sessions.ensure(...args);
  }
  read(...args: Parameters<PgPersonalCompanion['read']>) {
    return this.sessions.read(...args);
  }
  visit(...args: Parameters<PgPersonalCompanion['visit']>) {
    return this.sessions.visit(...args);
  }
  isSession(...args: Parameters<PgPersonalCompanion['isSession']>) {
    return this.sessions.isSession(...args);
  }
}
export function createH2hPlugin(pool: Pool, workspaceId: string): Plugin.Object {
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
