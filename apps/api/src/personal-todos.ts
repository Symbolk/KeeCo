import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type { Pool } from 'pg';
import { newEntityId, isEntityId } from '@keeco/ids';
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
class TodoError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** Both adapters use one account-scoped contract; a tenant switch never changes ownership. */
export class PersonalTodos {
  constructor(private readonly query: Query) {}

  static postgres(pool: Pool) {
    return new PersonalTodos(async (sql, values) => {
      let index = 0;
      return (
        await pool.query<Row>(
          sql.replace(/\?/g, () => `$${++index}`),
          values
        )
      ).rows;
    });
  }

  static async sqlite(database: SqliteDatabase) {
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
    return new PersonalTodos(
      async (sql, values) => (await database.query(sql, values)).rows as unknown as Row[]
    );
  }

  async list(accountId: string, cursor?: string): Promise<PersonalTodoPage> {
    const rows = await this.query(
      `SELECT * FROM personal_todos WHERE account_id=?${cursor ? ' AND id<?' : ''} ORDER BY id DESC LIMIT 51`,
      [accountId, ...(cursor ? [cursor] : [])]
    );
    return {
      todos: rows.slice(0, 50).map(view),
      ...(rows.length > 50 ? { nextCursor: rows[49]!.id } : {})
    };
  }

  async create(accountId: string, body: z.infer<typeof personalTodoCreateSchema>) {
    const now = new Date().toISOString();
    await this.query(
      `INSERT INTO personal_todos(id,account_id,title,completed,revision,command_key,initial_title,created_at,updated_at)
      VALUES(?,?,?,0,1,?,?,?,?) ON CONFLICT(account_id,command_key) DO NOTHING`,
      [newEntityId(), accountId, body.title, body.commandKey, body.title, now, now]
    );
    const [row] = await this.query(
      'SELECT * FROM personal_todos WHERE account_id=? AND command_key=?',
      [accountId, body.commandKey]
    );
    if (!row || row.initial_title !== body.title)
      throw new TodoError(409, '新增请求已变化，请重新提交。');
    return view(row);
  }

  async update(accountId: string, id: string, body: z.infer<typeof personalTodoUpdateSchema>) {
    const rows = await this.query(
      `UPDATE personal_todos SET title=?,completed=?,revision=revision+1,updated_at=?
      WHERE account_id=? AND id=? AND revision=? RETURNING *`,
      [
        body.title,
        Number(body.completed),
        new Date().toISOString(),
        accountId,
        id,
        body.expectedRevision
      ]
    );
    if (rows[0]) return view(rows[0]);
    const [current] = await this.query('SELECT * FROM personal_todos WHERE account_id=? AND id=?', [
      accountId,
      id
    ]);
    if (!current) throw new TodoError(404, '待办不存在或不可访问。');
    if (current.title === body.title && current.completed === Number(body.completed))
      return view(current);
    throw new TodoError(409, '待办已发生变化，请刷新后重试。');
  }
}

export function registerPersonalTodoRoutes(
  app: FastifyInstance,
  options: {
    service: PersonalTodos;
    accountId: (request: FastifyRequest) => string | undefined;
  }
) {
  const handle =
    (action: (accountId: string, request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      const accountId = options.accountId(request);
      if (!accountId)
        return reply
          .code(401)
          .send({ error: { code: 'authentication_required', message: '请先登录。' } });
      try {
        return await action(accountId, request);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'todo_invalid', message: '请输入有效的待办内容。' } });
        if (error instanceof TodoError)
          return reply
            .code(error.status)
            .send({ error: { code: 'todo_conflict', message: error.message } });
        throw error;
      }
    };
  app.get(
    '/api/v1/personal-todos',
    handle((accountId, request) => {
      const query = z
        .strictObject({ cursor: z.string().refine(isEntityId).optional() })
        .parse(request.query);
      return options.service.list(accountId, query.cursor);
    })
  );
  app.post(
    '/api/v1/personal-todos',
    handle(async (accountId, request) => ({
      todo: await options.service.create(accountId, personalTodoCreateSchema.parse(request.body))
    }))
  );
  app.post(
    '/api/v1/personal-todos/:id',
    handle(async (accountId, request) => {
      const { id } = z.object({ id: z.string().refine(isEntityId) }).parse(request.params);
      return {
        todo: await options.service.update(
          accountId,
          id,
          personalTodoUpdateSchema.parse(request.body)
        )
      };
    })
  );
}
