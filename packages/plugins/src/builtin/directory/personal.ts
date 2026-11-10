import { z } from 'zod';
import type { Pool } from 'pg';
import { executionValueDigest } from '@keeco/agent-runtime';
import { newEntityId } from '@keeco/ids';
import { pgExecutor, type SqliteDatabase } from '@keeco/storage';
import {
  PersonalContactRepository,
  personalContactsMigration,
  personalContactCreateSchema,
  personalContactUpdateSchema,
  personalContactRemoveSchema,
  personalContactListSchema,
  type ContactQuery,
  type ContactRow
} from './personal-repository.js';
export * from './personal-repository.js';
import type { ApplicationInvocation } from '../application-invocation.js';

/** Admission must fence current application policy, resource ownership and final commit. */
export type ContactAdmission = <T>(
  invocation: ApplicationInvocation,
  ownerId: string,
  capability: string,
  action: () => Promise<T>
) => Promise<T>;

/** Contacts are content owned by a person, never an identity or enterprise membership. */
export class PersonalContacts {
  private readonly repository: PersonalContactRepository;
  private readonly incarnation = newEntityId();
  private closed = false;
  private constructor(
    private readonly contactQuery: ContactQuery,
    private readonly admission: ContactAdmission
  ) {
    this.repository = new PersonalContactRepository(contactQuery);
  }

  static async sqlite(database: SqliteDatabase, admission: ContactAdmission) {
    await database.migrate('personal_contacts', 1, [
      {
        script: true,
        sql: personalContactsMigration
      }
    ]);
    return new PersonalContacts(
      async (sql, values) =>
        (await database.query(sql.replace(/\bsubject_id\b/g, 'owner_id'), values))
          .rows as unknown as ContactRow[],
      admission
    );
  }

  static postgres(pool: Pool, admission: ContactAdmission) {
    return new PersonalContacts(async (sql, values) => {
      let index = 0;
      return (
        await pgExecutor(pool).query<ContactRow>(
          sql.replace(/\bsubject_id\b/g, 'account_id').replace(/\?/g, () => `$${++index}`),
          values
        )
      ).rows;
    }, admission);
  }

  async probe() {
    if (this.closed) throw new Error('directory_host_unavailable');
    await this.contactQuery('SELECT * FROM personal_contacts LIMIT 0', []);
    if (this.closed) throw new Error('directory_host_unavailable');
    return { version: '0.1.0', abi: 'keeco-directory-local-v1', incarnation: this.incarnation };
  }

  dispose() {
    this.closed = true;
  }

  forInvocation(invocation: ApplicationInvocation) {
    const execute = <T>(
      ownerId: string,
      capability: string,
      args: Record<string, unknown>,
      action: () => Promise<T>
    ) => {
      if (this.closed) return Promise.reject(new Error('directory_host_unavailable'));
      if (!this.admission || !invocation)
        return Promise.reject(new Error('directory_invocation_required'));
      if (
        invocation.kind === 'agent' &&
        invocation.context.argumentsDigest !== executionValueDigest(args)
      )
        return Promise.reject(new Error('application_arguments_changed'));
      return this.admission(invocation, ownerId, capability, async () => {
        if (this.closed) throw new Error('directory_host_unavailable');
        const result = await action();
        if (this.closed) throw new Error('directory_host_unavailable');
        return result;
      }).then((result) => {
        // Disposal can happen while the admission owner awaits its final guards.
        if (this.closed) throw new Error('directory_host_unavailable');
        return result;
      });
    };
    return {
      list: (ownerId: string, raw: z.input<typeof personalContactListSchema>) => {
        const input = personalContactListSchema.parse(raw);
        return execute(ownerId, 'directory.read', input, () =>
          this.repository.list(ownerId, input)
        );
      },
      create: (ownerId: string, raw: z.input<typeof personalContactCreateSchema>) => {
        const { commandKey, ...body } = personalContactCreateSchema.parse(raw);
        return execute(ownerId, 'directory.create', body, async () => {
          if (
            invocation.kind === 'agent' &&
            commandKey !== `${invocation.principal.runId}:${invocation.context.callId?.slice(5)}`
          )
            throw new Error('application_command_changed');
          return this.repository.create(ownerId, { ...body, commandKey });
        });
      },
      update: (ownerId: string, id: string, raw: z.input<typeof personalContactUpdateSchema>) => {
        const input = personalContactUpdateSchema.parse(raw);
        return execute(ownerId, 'directory.update', { id, ...input }, () =>
          this.repository.update(ownerId, id, input)
        );
      },
      remove: (ownerId: string, id: string, raw: z.input<typeof personalContactRemoveSchema>) => {
        const input = personalContactRemoveSchema.parse(raw);
        return execute(ownerId, 'directory.delete', { id, ...input }, () =>
          this.repository.remove(ownerId, id, input.expectedRevision)
        );
      }
    };
  }
}
