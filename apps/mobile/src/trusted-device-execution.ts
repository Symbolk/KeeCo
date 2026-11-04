import { z } from 'zod';
import {
  resourceBindingSchema,
  semanticActionSchema,
  closeReasonSchema,
  providerCapabilitiesSchema
} from '@keeco/contracts/interaction';
import {
  observeRequestSchema,
  trustedResourceSpecSchema,
  trustedExecutionEnvelopeSchema
} from '@keeco/contracts/interaction-provider';

/** Additive optional facility, independent of the engine ABI. No OS grant implies a KeeCo grant. */
export const DEVICE_EXECUTION_ABI = 1;
export const DEVICE_EXECUTION_MAX_MESSAGE_BYTES = 64 * 1024;
export const DEVICE_EXECUTION_MAX_PENDING = 8;
const incarnation = z.string().min(1).max(128);
export const deviceExecutionDescriptionSchema = z.strictObject({
  abi: z.literal(DEVICE_EXECUTION_ABI),
  incarnation,
  backend: z.literal('shizuku-shell'),
  readQueries: z.boolean().optional(),
  capabilities: providerCapabilitiesSchema.refine(
    (caps) =>
      caps.protocolVersion.major === 1 &&
      caps.protocolVersion.minor === 0 &&
      caps.providerId === 'android-device' &&
      caps.platform.os === 'android' &&
      caps.surfaceKinds.every((kind) => kind === 'mobile-screen') &&
      caps.observationModes.every((mode) => mode === 'image') &&
      caps.executionModes.every((mode) => mode === 'foreground') &&
      caps.backgroundActions.length === 0 &&
      !caps.fileTransfer.upload &&
      !caps.fileTransfer.download,
    'unsupported_device_capabilities'
  )
});
/** Human callers have a controller lease and an invocation; they have no Run. */
export const humanDeviceEnvelopeSchema = trustedExecutionEnvelopeSchema
  .omit({ runId: true })
  .extend({ actor: z.literal('human') });
export type HumanDeviceEnvelope = z.infer<typeof humanDeviceEnvelopeSchema>;
export const deviceExecutionRequestSchema = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('open'),
    incarnation,
    spec: trustedResourceSpecSchema,
    binding: resourceBindingSchema
  }),
  z.strictObject({
    operation: z.literal('observe'),
    incarnation,
    binding: resourceBindingSchema,
    request: observeRequestSchema,
    envelope: trustedExecutionEnvelopeSchema
  }),
  z.strictObject({
    operation: z.literal('act'),
    incarnation,
    action: semanticActionSchema,
    envelope: trustedExecutionEnvelopeSchema
  }),
  z.strictObject({
    operation: z.literal('human-observe'),
    incarnation,
    binding: resourceBindingSchema,
    request: observeRequestSchema,
    envelope: humanDeviceEnvelopeSchema
  }),
  z.strictObject({
    operation: z.literal('human-act'),
    incarnation,
    action: semanticActionSchema,
    envelope: humanDeviceEnvelopeSchema
  }),
  z.strictObject({
    operation: z.literal('close'),
    incarnation,
    binding: resourceBindingSchema,
    reason: closeReasonSchema
  })
]);
export type DeviceExecutionRequest = z.infer<typeof deviceExecutionRequestSchema>;
export const deviceExecutionEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('result'),
    incarnation,
    handle: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    value: z.unknown()
  }),
  z.strictObject({
    kind: z.literal('error'),
    incarnation,
    handle: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    code: z.enum(['unavailable', 'revoked', 'stale', 'interrupted', 'unknown'])
  })
]);

export interface TrustedDeviceExecutionFacility {
  describe(): string;
  /** Optional Android read-only extension. Does not create KeeCo grants. */
  control?(operation: 'status' | 'request-permission' | 'disconnect' | 'suspend'): string;
  /** Returns immediately. Events may arrive only after submit returns; handles are never reused in an incarnation. */
  submit(payload: string): number;
  /** A request to stop, never proof that an external effect was prevented. */
  cancel(handle: number): void;
  /** Dedicated bounded native event lane; never replace the engine's HTTP/timer sink. */
  subscribe(sink: (event: string) => void): () => void;
  /** Bounded local frame chunks. Never performs Binder work on the JS thread. */
  readFrame?(handle: number, offset: number): string;
  releaseFrame?(handle: number): void;
  /** Optional trusted-only finite-window mirror. Never creates a KeeCo permission or lease. */
  renewWindow?(binding: string, fence: number): void;
  stopWindow?(resourceId: string): void;
  finishWindow?(resourceId: string): void;
  /** Local evidence for this exact retired activation; never a new endpoint's health. */
  cleanupWindow?(binding: string): string;
}

export function parseDeviceExecutionJson(raw: string): unknown {
  if (
    typeof raw !== 'string' ||
    raw.length > DEVICE_EXECUTION_MAX_MESSAGE_BYTES ||
    new TextEncoder().encode(raw).byteLength > DEVICE_EXECUTION_MAX_MESSAGE_BYTES
  )
    throw new Error('device_execution_message_too_large');
  return JSON.parse(raw);
}
