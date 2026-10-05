import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { Pool } from 'pg';
import { TeamSpaceService } from './team-spaces.js';

declare module '@keeco/cordis' {
  interface Context {
    teamSpaces: TeamSpaceHost;
  }
}
export class TeamSpaceHost extends Service {
  readonly teams: TeamSpaceService;
  constructor(ctx: Context, pool: Pool) {
    super(ctx, 'teamSpaces');
    this.teams = new TeamSpaceService(pool);
  }
  async release(): Promise<void> {
    this.teams.close();
    await this.teams.drain();
  }
}
/** Borrows the pool; disposal drains transactions before the pool owner closes it. */
export function createTeamSpacesPlugin(pool: Pool): Plugin.Object {
  return {
    name: 'keeco-team-spaces',
    apply(ctx) {
      const host = new TeamSpaceHost(ctx, pool);
      ctx.effect(() => () => host.release(), 'keeco-team-spaces');
    }
  };
}
