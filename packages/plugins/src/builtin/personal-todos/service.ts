import { executionValueDigest } from '@keeco/agent-runtime';
import type { ApplicationInvocation } from '../application-invocation.js';
export type TodoAdmission = <T>(
  invocation: ApplicationInvocation,
  ownerId: string,
  capability: string,
  action: () => Promise<T>
) => Promise<T>;
import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import { pgExecutor, type SqliteDatabase } from '@keeco/storage';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  personalTodoCreateSchema,
  personalTodoUpdateSchema,
  type PersonalTodo,
  type PersonalTodoPage
} from '@keeco/contracts';
import { z } from 'zod';

type Row = {
  id: string;
  title: string;
  completed: number;
  revision: number;
  initial_title: string;
  created_at: string;
  updated_at: string;
};
type Query = (sql: string, values: (string | number)[]) => Promise<Row[]>;
const view = (row: Row): PersonalTodo => ({
  id: row.id,
  title: row.title,
  completed: row.completed === 1,
  revision: row.revision,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});
export class TodoError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** Both adapters use one account-scoped contract; a tenant switch never changes ownership. */
export class PersonalTodos {
  private readonly incarnation = newEntityId();
  private closed = false;
  constructor(
    private readonly query: Query,
    private readonly admission?: TodoAdmission
  ) {}
  async probe() {
    if (this.closed) throw new Error('todos_host_unavailable');
    await this.query('SELECT * FROM personal_todos LIMIT 0', []);
    if (this.closed) throw new Error('todos_host_unavailable');
    return { version: '0.1.0', abi: 'keeco-todos-local-v1', incarnation: this.incarnation };
  }
  dispose() {
    this.closed = true;
  }
  forInvocation(invocation: ApplicationInvocation) {
    const execute = async <T>(
      ownerId: string,
      capability: string,
      args: Record<string, unknown>,
      action: () => Promise<T>
    ) => {
      if (this.closed || !this.admission) throw new Error('todos_invocation_unavailable');
      if (
        invocation.kind === 'agent' &&
        invocation.context.argumentsDigest !== executionValueDigest(args)
      )
        throw new Error('application_arguments_changed');
      const result = await this.admission(invocation, ownerId, capability, async () => {
        if (this.closed) throw new Error('todos_invocation_unavailable');
        const result = await action();
        if (this.closed) throw new Error('todos_invocation_unavailable');
        return result;
      });
      // The admission owner may await final guards after the domain action returns.
      if (this.closed) throw new Error('todos_invocation_unavailable');
      return result;
    };
    return {
      list: (ownerId: string, cursor?: string) =>
        execute(ownerId, 'todos.read', cursor ? { cursor } : {}, () =>
          this.readRows(ownerId, cursor)
        ),
      create: async (ownerId: string, input: z.infer<typeof personalTodoCreateSchema>) => {
        const body = personalTodoCreateSchema.parse(input);
        return execute(ownerId, 'todos.create', { title: body.title }, async () => {
          if (
            invocation.kind === 'agent' &&
            body.commandKey !==
              `${invocation.principal.runId}:${invocation.context.callId?.slice(5)}`
          )
            throw new Error('application_command_changed');
          return this.createRow(ownerId, body);
        });
      },
      update: (ownerId: string, id: string, input: z.infer<typeof personalTodoUpdateSchema>) => {
        const body = personalTodoUpdateSchema.parse(input);
        return execute(ownerId, 'todos.update', { id, ...body }, () =>
          this.updateRow(ownerId, id, body)
        );
      }
    };
  }

  static postgres(pool: Pool, admission?: TodoAdmission) {
    return new PersonalTodos(async (sql, values) => {
      let index = 0;
      return (
        await pgExecutor(pool).query<Row>(
          sql.replace(/\bsubject_id\b/g, 'account_id').replace(/\?/g, () => `$${++index}`),
          values
        )
      ).rows;
    }, admission);
  }

  static async sqlite(database: SqliteDatabase, admission?: TodoAdmission) {
    await database.migrate('personal_todos', 1, [
      {
        script: true,
        sql: `
      CREATE TABLE personal_todos (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL,
        title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1)),
        revision INTEGER NOT NULL DEFAULT 1, command_key TEXT NOT NULL, initial_title TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(account_id,command_key));
      CREATE INDEX personal_todos_account_page ON personal_todos(account_id,id DESC);
    `
      }
    ]);
    await migrateLocalOwnerTables(database, 'personal_todos', [
      { table: 'personal_todos', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
    return new PersonalTodos(
      async (sql, values) =>
        (await database.query(sql.replace(/\bsubject_id\b/g, 'owner_id'), values))
          .rows as unknown as Row[],
      admission
    );
  }

  private requireUnboundStore() {
    if (this.closed || this.admission) throw new Error('todos_invocation_required');
  }
  list(subjectId: string, cursor?: string) {
    this.requireUnboundStore();
    return this.readRows(subjectId, cursor);
  }
  create(subjectId: string, body: z.infer<typeof personalTodoCreateSchema>) {
    this.requireUnboundStore();
    return this.createRow(subjectId, body);
  }
  update(subjectId: string, id: string, body: z.infer<typeof personalTodoUpdateSchema>) {
    this.requireUnboundStore();
    return this.updateRow(subjectId, id, body);
  }
  private async readRows(subjectId: string, cursor?: string): Promise<PersonalTodoPage> {
    const rows = await this.query(
      `SELECT * FROM personal_todos WHERE subject_id=?${cursor ? ' AND id<?' : ''} ORDER BY id DESC LIMIT 51`,
      [subjectId, ...(cursor ? [cursor] : [])]
    );
    return {
      todos: rows.slice(0, 50).map(view),
      ...(rows.length > 50 ? { nextCursor: rows[49]!.id } : {})
    };
  }

  private async createRow(subjectId: string, body: z.infer<typeof personalTodoCreateSchema>) {
    const now = new Date().toISOString();
    await this.query(
      `INSERT INTO personal_todos(id,subject_id,title,completed,revision,command_key,initial_title,created_at,updated_at)
      VALUES(?,?,?,0,1,?,?,?,?) ON CONFLICT(subject_id,command_key) DO NOTHING`,
      [newEntityId(), subjectId, body.title, body.commandKey, body.title, now, now]
    );
    const [row] = await this.query(
      'SELECT * FROM personal_todos WHERE subject_id=? AND command_key=?',
      [subjectId, body.commandKey]
    );
    if (!row || row.initial_title !== body.title)
      throw new TodoError(409, '新增请求已变化，请重新提交。');
    return view(row);
  }

  private async updateRow(
    subjectId: string,
    id: string,
    body: z.infer<typeof personalTodoUpdateSchema>
  ) {
    const rows = await this.query(
      `UPDATE personal_todos SET title=?,completed=?,revision=revision+1,updated_at=?
      WHERE subject_id=? AND id=? AND revision=? RETURNING *`,
      [
        body.title,
        Number(body.completed),
        new Date().toISOString(),
        subjectId,
        id,
        body.expectedRevision
      ]
    );
    if (rows[0]) return view(rows[0]);
    const [current] = await this.query('SELECT * FROM personal_todos WHERE subject_id=? AND id=?', [
      subjectId,
      id
    ]);
    if (!current) throw new TodoError(404, '待办不存在或不可访问。');
    if (current.title === body.title && current.completed === Number(body.completed))
      return view(current);
    throw new TodoError(409, '待办已发生变化，请刷新后重试。');
  }
}
