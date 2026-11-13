import { z } from 'zod';

export const appEntityIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

/** Supplied by the authenticated host. Account references belong to the identity provider. */
export const appOwnerSchema = z
  .strictObject({
    kind: z.enum(['local-owner', 'account', 'enterprise']),
    id: z.union([appEntityIdSchema, z.string().regex(/^acct:[A-Za-z0-9_-]{1,200}$/)])
  })
  .refine((owner) => owner.kind === 'account' || appEntityIdSchema.safeParse(owner.id).success, {
    path: ['id']
  });
export type AppOwner = z.infer<typeof appOwnerSchema>;

export const appKindSchema = z.enum(['builtin', 'os', 'external', 'standalone']);
export type AppKind = z.infer<typeof appKindSchema>;

/** Assigned by serving-host composition, never by an install form. */
export const appHostTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('local-device'),
    host: z.enum(['desktop', 'mobile']),
    hostId: appEntityIdSchema
  }),
  z.strictObject({
    kind: z.literal('server-service'),
    host: z.literal('web'),
    hostId: appEntityIdSchema
  })
]);
export type AppHostTarget = z.infer<typeof appHostTargetSchema>;
