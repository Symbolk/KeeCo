import { z } from 'zod';

export const notificationPushSubscriptionSchema = z.strictObject({
  endpoint: z.url().max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/)
  })
});
export type NotificationPushSubscription = z.infer<typeof notificationPushSubscriptionSchema>;
export const notificationPushRequestSchema = z.strictObject({
  accountId: z.uuidv7().optional(),
  subscription: notificationPushSubscriptionSchema
});
export interface NotificationPushStatus {
  available: boolean;
  publicKey: string | null;
  subscriptions: { id: string; lastStatus: 'pending' | 'accepted' | 'failed' | null }[];
}
