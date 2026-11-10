import { z } from 'zod';
import {
  personalTodoCreateSchema,
  personalTodoUpdateSchema,
  personalTodoRemoveSchema
} from './personal-todos.js';
const id = z.uuid({ version: 'v7' }).refine((v) => v === v.toLowerCase());
export const todoShareSchema = z
  .strictObject({
    commandKey: z.string().min(1).max(200),
    expectedRevision: z.number().int().positive(),
    members: z
      .array(
        z.strictObject({
          accountId: id,
          role: z.enum(['assignee', 'participant']),
          organizationId: id.nullable().default(null)
        })
      )
      .max(50)
  })
  .refine(
    (v) =>
      new Set(v.members.map((m) => m.accountId)).size === v.members.length &&
      v.members.filter((m) => m.role === 'assignee').length <= 1,
    '人员不能重复，负责人只能一人'
  );
export const internalTodoCreateSchema = personalTodoCreateSchema.extend({
  members: todoShareSchema.shape.members.optional()
});
export interface TodoSharing {
  ownerAccountId: string;
  ownerName: string;
  role: 'owner' | 'assignee' | 'participant';
  canEdit: boolean;
  canShare: boolean;
  canDelete: boolean;
  members: {
    accountId: string;
    name: string;
    role: 'assignee' | 'participant';
    organizationId: string | null;
  }[];
}
export const accountTodoCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), cursor: id.optional() }),
  z.strictObject({ action: z.literal('get'), id }),
  z.strictObject({ action: z.literal('create'), body: internalTodoCreateSchema }),
  z.strictObject({ action: z.literal('update'), id, body: personalTodoUpdateSchema }),
  z.strictObject({ action: z.literal('delete'), id, body: personalTodoRemoveSchema }),
  z.strictObject({ action: z.literal('share'), id, body: todoShareSchema }),
  z.strictObject({
    action: z.literal('people'),
    query: z.string().trim().max(200).default(''),
    accountId: id.optional()
  }),
  z.strictObject({
    action: z.literal('notifications'),
    limit: z.number().int().min(1).max(50).default(20)
  }),
  z.strictObject({ action: z.literal('notification-read'), id }),
  z.strictObject({ action: z.literal('capabilities') })
]);
export const mobileAccountTodoSchema = z.strictObject({
  connectionId: id,
  input: accountTodoCommandSchema
});
