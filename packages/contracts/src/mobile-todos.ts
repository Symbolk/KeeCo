import { z } from 'zod';
import {
  personalTodoCreateSchema,
  personalTodoUpdateSchema,
  personalTodoRemoveSchema
} from './personal-todos.js';
const id = z.uuid({ version: 'v7' }).refine((value) => value === value.toLowerCase());
export const mobileTodoPayloads = {
  'todo.capabilities': z.strictObject({}),
  'todo.reminders.open': z.strictObject({}),
  'todo.reminders.request': z.strictObject({}),
  'todo.links': z.strictObject({
    kind: z.enum(['calendar', 'session', 'document', 'attachment']),
    target: id
  }),
  'todo.list': z.strictObject({ cursor: id.optional() }),
  'todo.get': z.strictObject({ id }),
  'todo.create': personalTodoCreateSchema,
  'todo.update': personalTodoUpdateSchema.extend({ id }),
  'todo.delete': personalTodoRemoveSchema.extend({ id })
};
export type MobileTodoOperation = keyof typeof mobileTodoPayloads;
