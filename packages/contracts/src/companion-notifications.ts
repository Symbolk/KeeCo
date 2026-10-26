import { z } from 'zod';
const id = z.uuidv7().regex(/^[a-f0-9-]+$/);
const item = z.strictObject({
  id,
  sessionId: id,
  questionId: id.nullable(),
  announce: z.boolean()
});
/** Private host protocol: no message contents, arbitrary routes, paths or credentials. */
export const companionNotificationBatchSchema = z
  .strictObject({
    accountId: id.nullable(),
    notifications: z.array(item).max(32)
  })
  .refine(
    (value) =>
      (value.accountId !== null || !value.notifications.length) &&
      new Set(value.notifications.map((item) => item.id)).size === value.notifications.length
  );
export const companionNotificationReceiptSchema = z.strictObject({
  supported: z.boolean(),
  shown: z.array(id).max(32),
  failed: z.array(id).max(32)
});
export type CompanionNotificationBatch = z.infer<typeof companionNotificationBatchSchema>;
export type CompanionNotificationReceipt = z.infer<typeof companionNotificationReceiptSchema>;
export interface CompanionNotificationHost {
  available(): Promise<boolean>;
  sync(batch: CompanionNotificationBatch): Promise<CompanionNotificationReceipt>;
}
