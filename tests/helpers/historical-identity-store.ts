import { PgIdentityStore } from '@keeco/identity';

/** Account-liveness fixture for rehearsals pinned before migration 0079.
 * These suites exercise historical role migrations with today's service;
 * all user, session and directory operations still use the actual PG store.
 * Current-schema participation is tested with the unmodified PgIdentityStore
 * in account-participation.pg.test.ts. Never use this fixture in app wiring.
 */
export class HistoricalIdentityStore extends PgIdentityStore {
  protected override async createPasswordAccount(): Promise<void> {
    // Explicitly pinned pre-0079 rehearsal; these account tables do not exist.
  }
  override async isLoginSubjectActive(id: string): Promise<boolean> {
    return (await this.getUser(id)) !== null;
  }
  override async isAccountSubjectActive(id: string): Promise<boolean> {
    return (await this.getUser(id)) !== null;
  }
}
