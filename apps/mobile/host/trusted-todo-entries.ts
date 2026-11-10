import { mobileTodoPayloads } from '@keeco/contracts/mobile-native-bridge';
import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import {
  previouslyPublishedTodoSharing,
  todoApplicationDescription,
  todoApplicationDescriptions
} from '@keeco/plugins/composition/todo-application';
import {
  TodoRepository,
  TodoError,
  todoDetailsMigration,
  todoInitialMigration,
  type TodoRow
} from '@keeco/plugins/builtin/personal-todos/portable';
import type { TrustedEntryHandler } from './trusted-engine-core.js';
import { openTrustedBuiltin, type TrustedBuiltinInput } from './trusted-builtin-application.js';
export async function openTrustedTodos(input: TrustedBuiltinInput) {
  const db = input.driver;
  await db.migrate('personal_todos', 1, [{ script: true, sql: todoInitialMigration }]);
  await migrateLocalOwnerTables(db, 'personal_todos', [
    { table: 'personal_todos', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
  ]);
  await db.migrate(
    'personal_todos_details',
    1,
    todoDetailsMigration.map((sql) => ({ sql }))
  );
  const application = await openTrustedBuiltin({
    ...input,
    domain: 'todos',
    destination: '本机待办',
    definitions: todoApplicationDescriptions(),
    retainedDefinitions: [previouslyPublishedTodoSharing()],
    definition: todoApplicationDescription(),
    implementation: {
      entryId: 'keeco-personal-todos',
      name: '@keeco/plugins/builtin/personal-todos',
      version: '0.1.0',
      abi: 'keeco-todos-local-v1'
    }
  });
  async function access(capability = 'todos.read') {
    const { owner: live, driver } = await application.admit(capability);
    const repo = new TodoRepository(
      async (sql, params) =>
        (await driver.query(sql.replace(/\bsubject_id\b/g, 'owner_id'), params))
          .rows as unknown as TodoRow[],
      async (statements) => {
        await driver.transaction(
          statements.map((s) => ({ ...s, sql: s.sql.replace(/\bsubject_id\b/g, 'owner_id') }))
        );
      }
    );
    return { repo, owner: live.ownerId, live, driver };
  }
  const entries = new Map<string, TrustedEntryHandler>();
  for (const operation of Object.keys(mobileTodoPayloads).filter(
    (op) => !['todo.capabilities', 'todo.reminders.request', 'todo.reminders.open'].includes(op)
  ) as (keyof typeof mobileTodoPayloads)[])
    entries.set(operation, async (raw) => {
      const parsed = mobileTodoPayloads[operation].safeParse(raw);
      if (!parsed.success)
        return { ok: false, status: 400, code: 'todo_invalid', message: '请输入有效的待办内容。' };
      try {
        const capability =
          operation === 'todo.list' || operation === 'todo.get' || operation === 'todo.links'
            ? 'todos.read'
            : operation.replace('todo.', 'todos.');
        const { repo, owner } = await access(capability);
        if (operation === 'todo.links') {
          const p = mobileTodoPayloads['todo.links'].parse(raw);
          return repo.linked(owner, p.kind, p.target);
        }
        if (operation === 'todo.list')
          return await repo.list(owner, mobileTodoPayloads['todo.list'].parse(raw).cursor);
        if (operation === 'todo.get')
          return { todo: await repo.get(owner, mobileTodoPayloads['todo.get'].parse(raw).id) };
        if (operation === 'todo.create')
          return { todo: await repo.create(owner, mobileTodoPayloads['todo.create'].parse(raw)) };
        if (operation === 'todo.delete') {
          const p = mobileTodoPayloads['todo.delete'].parse(raw);
          return await repo.remove(owner, p.id, p.expectedRevision);
        }
        const { id, ...body } = mobileTodoPayloads['todo.update'].parse(raw);
        return { todo: await repo.update(owner, id, body) };
      } catch (error) {
        return {
          ok: false,
          status: error instanceof TodoError ? error.status : 409,
          code: 'todo_failed',
          message:
            error instanceof TodoError ? error.message : '待办状态或权限已变化，请重新打开后重试。'
        };
      }
    });
  return { entries, access };
}
