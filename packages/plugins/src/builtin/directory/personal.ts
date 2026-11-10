import { z } from 'zod';
import type { Pool } from 'pg';
import { executionValueDigest } from '@keeco/agent-runtime';
import { isEntityId, newEntityId } from '@keeco/ids';
import { pgExecutor, type SqliteDatabase } from '@keeco/storage';
import type { ApplicationInvocation } from '../application-invocation.js';

export const personalContactFields = z.strictObject({
  name: z.string().trim().min(1).max(200),
  email: z.union([z.literal(''), z.email().max(320)]).default(''),
  phone: z.string().trim().max(100).default(''),
  notes: z.string().max(10000).default('')
});
export const personalContactCreateSchema = personalContactFields.extend({
  commandKey: z.string().min(1).max(300)
});
export const personalContactUpdateSchema = personalContactFields.extend({
  expectedRevision: z.number().int().positive()
});
export const personalContactRemoveSchema = z.strictObject({
  expectedRevision: z.number().int().positive()
});
export const personalContactListSchema = z.strictObject({
  query: z.string().trim().max(1000).default(''),
  cursor: z.string().refine(isEntityId).optional()
});

/** Admission must fence current application policy, resource ownership and final commit. */
export type ContactAdmission = <T>(
  invocation: ApplicationInvocation,
  ownerId: string,
  capability: string,
  action: () => Promise<T>
) => Promise<T>;

type ContactRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  notes: string;
  revision: number;
  initial_body: string;
  deleted: number;
  created_at: string;
  updated_at: string;
};
type Query = (sql: string, values: (string | number)[]) => Promise<ContactRow[]>;
const view = (row: ContactRow) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  phone: row.phone,
  notes: row.notes,
  revision: Number(row.revision),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});
export type PersonalContact = ReturnType<typeof view>;
export class ContactError extends Error {
  constructor(
    readonly statusCode: number,
    message: string
  ) {
    super(message);
  }
}

/** Contacts are content owned by a person, never an identity or enterprise membership. */
export class PersonalContacts {
  private readonly incarnation = newEntityId();
  private closed = false;
  private constructor(
    private readonly query: Query,
    private readonly admission: ContactAdmission
  ) {}

  static async sqlite(database: SqliteDatabase, admission: ContactAdmission) {
    await database.migrate('personal_contacts', 1, [
      {
        script: true,
        sql: `
      CREATE TABLE personal_contacts (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
        name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, notes TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
        command_key TEXT NOT NULL, initial_body TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(owner_id,command_key));
      CREATE INDEX personal_contacts_owner_page ON personal_contacts(owner_id,id DESC);
    `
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
    await this.query('SELECT * FROM personal_contacts LIMIT 0', []);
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
        return execute(ownerId, 'directory.read', input, () => this.listRows(ownerId, input));
      },
      create: (ownerId: string, raw: z.input<typeof personalContactCreateSchema>) => {
        const { commandKey, ...body } = personalContactCreateSchema.parse(raw);
        return execute(ownerId, 'directory.create', body, async () => {
          if (
            invocation.kind === 'agent' &&
            commandKey !== `${invocation.principal.runId}:${invocation.context.callId?.slice(5)}`
          )
            throw new Error('application_command_changed');
          return this.createRow(ownerId, { ...body, commandKey });
        });
      },
      update: (ownerId: string, id: string, raw: z.input<typeof personalContactUpdateSchema>) => {
        const input = personalContactUpdateSchema.parse(raw);
        return execute(ownerId, 'directory.update', { id, ...input }, () =>
          this.updateRow(ownerId, id, input)
        );
      },
      remove: (ownerId: string, id: string, raw: z.input<typeof personalContactRemoveSchema>) => {
        const input = personalContactRemoveSchema.parse(raw);
        return execute(ownerId, 'directory.delete', { id, ...input }, () =>
          this.removeRow(ownerId, id, input.expectedRevision)
        );
      }
    };
  }

  private async listRows(ownerId: string, input: z.infer<typeof personalContactListSchema>) {
    // Literal substring search: wildcard characters never expand the selected scope.
    const query = `%${input.query.toLocaleLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.query(
      `SELECT * FROM personal_contacts WHERE subject_id=? AND deleted=0
       AND (lower(name) LIKE ? ESCAPE '\\' OR lower(email) LIKE ? ESCAPE '\\' OR lower(phone) LIKE ? ESCAPE '\\')
       ${input.cursor ? 'AND id<?' : ''} ORDER BY id DESC LIMIT 51`,
      [ownerId, query, query, query, ...(input.cursor ? [input.cursor] : [])]
    );
    return {
      contacts: rows.slice(0, 50).map(view),
      ...(rows.length > 50 ? { nextCursor: rows[49]!.id } : {})
    };
  }

  private async createRow(ownerId: string, input: z.infer<typeof personalContactCreateSchema>) {
    const { commandKey, ...body } = input;
    const initialBody = JSON.stringify(body);
    const now = new Date().toISOString();
    await this.query(
      `INSERT INTO personal_contacts(id,subject_id,name,email,phone,notes,revision,command_key,initial_body,deleted,created_at,updated_at)
       VALUES(?,?,?,?,?,?,1,?,?,0,?,?) ON CONFLICT(subject_id,command_key) DO NOTHING`,
      [
        newEntityId(),
        ownerId,
        body.name,
        body.email,
        body.phone,
        body.notes,
        commandKey,
        initialBody,
        now,
        now
      ]
    );
    const [row] = await this.query(
      'SELECT * FROM personal_contacts WHERE subject_id=? AND command_key=?',
      [ownerId, commandKey]
    );
    if (!row || row.deleted || row.initial_body !== initialBody)
      throw new ContactError(409, '新增请求已变化或联系人已删除，请重新提交。');
    return view(row);
  }

  private async updateRow(
    ownerId: string,
    id: string,
    input: z.infer<typeof personalContactUpdateSchema>
  ) {
    const rows = await this.query(
      `UPDATE personal_contacts SET name=?,email=?,phone=?,notes=?,revision=revision+1,updated_at=?
       WHERE subject_id=? AND id=? AND revision=? AND deleted=0 RETURNING *`,
      [
        input.name,
        input.email,
        input.phone,
        input.notes,
        new Date().toISOString(),
        ownerId,
        id,
        input.expectedRevision
      ]
    );
    if (rows[0]) return view(rows[0]);
    const current = await this.current(ownerId, id);
    if (current.deleted) throw new ContactError(404, '联系人不存在或不可访问。');
    if (
      current.name === input.name &&
      current.email === input.email &&
      current.phone === input.phone &&
      current.notes === input.notes
    )
      return view(current);
    throw new ContactError(409, '联系人已发生变化，请刷新后重试。');
  }

  private async removeRow(ownerId: string, id: string, expectedRevision: number) {
    const rows = await this.query(
      `UPDATE personal_contacts SET deleted=1,revision=revision+1,updated_at=?
       WHERE subject_id=? AND id=? AND revision=? AND deleted=0 RETURNING *`,
      [new Date().toISOString(), ownerId, id, expectedRevision]
    );
    if (rows[0]) return { id, deleted: true as const, revision: Number(rows[0].revision) };
    const current = await this.current(ownerId, id);
    if (current.deleted && Number(current.revision) === expectedRevision + 1)
      return { id, deleted: true as const, revision: Number(current.revision) };
    throw new ContactError(409, '联系人已发生变化，请刷新后重试。');
  }

  private async current(ownerId: string, id: string) {
    const [row] = await this.query('SELECT * FROM personal_contacts WHERE subject_id=? AND id=?', [
      ownerId,
      id
    ]);
    if (!row) throw new ContactError(404, '联系人不存在或不可访问。');
    return row;
  }
}
