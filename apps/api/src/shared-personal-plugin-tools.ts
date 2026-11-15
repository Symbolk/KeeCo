import { z } from 'zod';
import {
  personalTodoToolDefinitions,
  type PersonalTodos
} from '@keeco/plugins/builtin/personal-todos';
import { notificationToolDefinitions } from '@keeco/plugins/builtin/notifications';
import type { NotificationService } from '@keeco/notifications';
import type { SharedPlugin, SharedPluginTool } from './plugin-mcp-sharing.js';
import type { LocalPluginAuthority } from './local-plugin-authority.js';

export function sharedPersonalPluginTools(options: {
  todos: PersonalTodos;
  notifications: NotificationService;
  todoPlugin: LocalPluginAuthority;
  notificationPlugin: LocalPluginAuthority;
}): SharedPlugin[] {
  const recent = notificationToolDefinitions[0]!,
    mark = notificationToolDefinitions[1]!;
  const listTodos = personalTodoToolDefinitions[0]!;
  const todos: SharedPluginTool[] = [
    {
      name: 'todos_read',
      title: listTodos.title,
      description: listTodos.description,
      schema: listTodos.schema,
      readOnly: true,
      call: (owner, args) =>
        options.todos
          .forInvocation({ kind: 'background', principal: owner })
          .list(owner.ownerId, args.cursor as string | undefined)
    },
    {
      name: 'todos_get',
      title: '读取单条待办',
      description: 'Read a todo by its KeeCo ID.',
      schema: z.strictObject({ id: z.uuidv7() }),
      readOnly: true,
      call: (owner, args) =>
        options.todos
          .forInvocation({ kind: 'background', principal: owner })
          .get(owner.ownerId, String(args.id))
    }
  ];
  const notifications: SharedPluginTool[] = [
    {
      name: 'notifications_read',
      title: recent.title,
      description: recent.description,
      schema: recent.schema,
      readOnly: true,
      call: (owner, args) =>
        options.notifications
          .forInvocation({ kind: 'background', principal: owner })
          .list(owner.scope.tenantId, owner.scope.userId, args.limit as number | undefined)
    },
    {
      name: 'notifications_mark_read',
      title: mark.title,
      description: mark.description,
      schema: mark.schema,
      readOnly: false,
      call: (owner, args) =>
        options.notifications
          .forInvocation({ kind: 'background', principal: owner })
          .markRead(owner.scope.tenantId, owner.scope.userId, String(args.id))
    }
  ];
  return [
    { key: '@keeco/bundle-todos', authority: options.todoPlugin, tools: todos },
    {
      key: '@keeco/bundle-notifications',
      authority: options.notificationPlugin,
      tools: notifications
    }
  ];
}
