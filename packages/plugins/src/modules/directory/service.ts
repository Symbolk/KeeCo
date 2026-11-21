import type { Pool } from 'pg';
import { pgExecutor } from '@keeco/storage';
import { directorySearchSchema } from './capabilities.js';

export interface DirectorySearchInput {
  readonly query: string;
  readonly offset: number;
  readonly limit: number;
}

/** Object-literal aliases (not interfaces) so pg's QueryResultRow constraint applies. */
export type DirectoryPerson = {
  readonly memberId: string;
  readonly accountId: string;
  readonly organizationId: string;
  readonly name: string;
  readonly email: string;
};

export type DirectoryTeam = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly organizationId: string;
  readonly parentTeamId: string | null;
};

export interface DirectoryPage<T> {
  readonly items: readonly T[];
  /** Non-null when another page exists within the same authorization scope. */
  readonly nextOffset: number | null;
}

/**
 * Directory reads are strictly tenant-scoped: the caller supplies only the
 * tenant ids the permission layer already cleared. This service never widens
 * that scope and never accepts a principal or member id from tool arguments.
 */
export class DirectoryService {
  constructor(private readonly pool: Pool) {}

  async searchPeople(
    tenantIds: readonly string[],
    raw: unknown
  ): Promise<DirectoryPage<DirectoryPerson>> {
    const input = directorySearchSchema.parse(raw);
    return this.page<DirectoryPerson>(input, (limit, offset) =>
      pgExecutor(this.pool)
        .query<DirectoryPerson>(
          `SELECT u.id AS "memberId", m.account_id AS "accountId",u.tenant_id AS "organizationId",u.display_name AS name,u.email
              FROM identity_users u JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked'
              JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
              WHERE u.tenant_id=ANY($1::text[]) AND u.status='active'
              AND ($2='' OR position(lower($2) in lower(u.display_name))>0 OR position(lower($2) in lower(u.email))>0)
              ORDER BY u.display_name,u.id LIMIT $3 OFFSET $4`,
          [tenantIds.slice(), input.query, limit, offset]
        )
        .then((result) => result.rows)
    );
  }

  async searchTeams(
    tenantIds: readonly string[],
    raw: unknown
  ): Promise<DirectoryPage<DirectoryTeam>> {
    const input = directorySearchSchema.parse(raw);
    return this.page<DirectoryTeam>(input, (limit, offset) =>
      pgExecutor(this.pool)
        .query<DirectoryTeam>(
          `SELECT id,name,description,tenant_id AS "organizationId",parent_team_id AS "parentTeamId" FROM teams
              WHERE tenant_id=ANY($1::text[]) AND NOT deleted AND status='active' AND ($2='' OR position(lower($2) in lower(name))>0)
              ORDER BY name,id LIMIT $3 OFFSET $4`,
          [tenantIds.slice(), input.query, limit, offset]
        )
        .then((result) => result.rows)
    );
  }

  private async page<T>(
    input: DirectorySearchInput,
    read: (limit: number, offset: number) => Promise<readonly T[]>
  ): Promise<DirectoryPage<T>> {
    const rows = await read(input.limit + 1, input.offset);
    const more = rows.length > input.limit;
    return {
      items: rows.slice(0, input.limit),
      nextOffset: more ? input.offset + input.limit : null
    };
  }
}
