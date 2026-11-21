import type { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import {
  personalContactCreateSchema,
  personalContactUpdateSchema,
  personalContactListSchema
} from '@keeco/contracts';
export {
  personalContactFields,
  personalContactCreateSchema,
  personalContactUpdateSchema,
  personalContactRemoveSchema,
  personalContactListSchema
} from '@keeco/contracts';
export type ContactRow = {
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
export type ContactQuery = (sql: string, values: (string | number)[]) => Promise<ContactRow[]>;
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

export const personalContactsMigration = `
      CREATE TABLE personal_contacts (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
        name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, notes TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
        command_key TEXT NOT NULL, initial_body TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(owner_id,command_key));
      CREATE INDEX personal_contacts_owner_page ON personal_contacts(owner_id,id DESC);
    `;
export class PersonalContactRepository {
  constructor(private readonly query: ContactQuery) {}
  async list(ownerId: string, input: z.infer<typeof personalContactListSchema>) {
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

  async create(ownerId: string, input: z.infer<typeof personalContactCreateSchema>) {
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

  async update(ownerId: string, id: string, input: z.infer<typeof personalContactUpdateSchema>) {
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

  async remove(ownerId: string, id: string, expectedRevision: number) {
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
