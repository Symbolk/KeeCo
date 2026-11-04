import { z } from 'zod';
import { semanticActionSchema } from './interaction/actions.js';

const resource = z.strictObject({ resourceId: z.uuid() });
const packageName = z
  .string()
  .max(200)
  .regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/);
export const mobileDeviceQuerySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('system-info') }),
  z.strictObject({
    kind: z.literal('package-info'),
    packages: z
      .array(packageName)
      .min(1)
      .max(16)
      .refine((names) => new Set(names).size === names.length, 'duplicate_packages')
  })
]);
export const mobileDeviceQueryResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('system-info'),
    sdk: z.number().int().min(24).max(100),
    release: z.string().max(128),
    securityPatch: z.string().max(128)
  }),
  z.strictObject({
    kind: z.literal('package-info'),
    packages: z
      .array(
        z.discriminatedUnion('found', [
          z.strictObject({ packageName, found: z.literal(false) }),
          z.strictObject({
            packageName,
            found: z.literal(true),
            versionName: z.string().max(256).nullable(),
            versionCode: z.string().regex(/^\d{1,20}$/),
            enabled: z.boolean()
          })
        ])
      )
      .max(16)
  })
]);
export const mobileDeviceStatusSchema = z.strictObject({
  state: z.enum([
    'not-installed',
    'not-started',
    'permission-required',
    'requesting',
    'binding',
    'ready',
    'revoked',
    'disconnected',
    'unsupported',
    'closed'
  ]),
  incarnation: z.string().min(1).max(128),
  readQueries: z.boolean(),
  // Logical detachment is not evidence that the OS process actually stopped.
  stopConfirmed: z.literal(false),
  cleanupPending: z.boolean().optional()
});
/** Intent-only public payloads. Authority fields are allocated by the trusted owner. */
export const mobileDeviceExecutionPayloads = {
  'device.execution.status': z.strictObject({}),
  'device.execution.permission.request': z.strictObject({}),
  'device.execution.disconnect': z.strictObject({}),
  'device.execution.query': mobileDeviceQuerySchema,
  'device.execution.describe': z.strictObject({}),
  'device.execution.open': z.strictObject({
    appRef: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/)
      .max(200)
  }),
  'device.execution.observe': resource.extend({
    request: z.strictObject({
      modes: z.array(z.literal('image')).length(1),
      imageLongEdgePx: z.number().int().min(64).max(1600).optional()
    })
  }),
  'device.execution.act': resource.extend({
    requestKey: z.string().min(1).max(160),
    action: semanticActionSchema
  }),
  'device.execution.close': resource
} as const;
export type MobileDeviceExecutionOperation = keyof typeof mobileDeviceExecutionPayloads;
