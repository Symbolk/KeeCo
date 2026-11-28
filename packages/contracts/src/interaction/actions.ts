import { z } from 'zod';
import { externalTokenSchema, revisionSchema } from './identity.js';
import { observedTargetSchema } from './observations.js';

/**
 * Semantic action union — plugin-system design §8.4 (WP02).
 *
 * Actions are what a model or human *means*, not platform events: providers
 * map them to DOM/AX/driver calls according to declared capabilities. The
 * union is strict — unknown fields, self-reported authority fields
 * (accountId, leaseId, fence, grantRef, provider endpoints) and unbounded
 * strings/arrays are structurally rejected, so authorization context can only
 * arrive through server-built trusted envelopes.
 *
 * Fixed units (§8.4): scroll deltas and pointer/drag coordinates are target
 * logical pixels; normalised and physical units are never mixed.
 */

/** Longest single set_text payload (code points). */
export const ACTION_TEXT_MAX = 20_000;
/** Select option count bound per action. */
export const ACTION_SELECT_VALUES_MAX = 64;
/** Key chord length bound. */
export const ACTION_KEYS_MAX = 8;
/** Logical-pixel magnitude bound for scroll deltas and coordinates. */
export const ACTION_PIXEL_MAX = 100_000;

const boundedText = z.string().max(ACTION_TEXT_MAX);
const logicalPixels = z.number().min(0).max(ACTION_PIXEL_MAX);
const scrollDelta = z.number().min(-ACTION_PIXEL_MAX).max(ACTION_PIXEL_MAX);
const pointSchema = z.strictObject({ x: logicalPixels, y: logicalPixels });

/**
 * Key token: printable key name or `Modifier+Key` chord. The recognised key
 * vocabulary is validated by the executing node per provider; the schema
 * fixes the format and length so arbitrary scripts can never ride along.
 */
export const keyTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9^](?:[A-Za-z0-9^+_-]{0,31})(?:\+[A-Za-z0-9^](?:[A-Za-z0-9^+_-]{0,31})){0,5}$/);
export type KeyToken = z.infer<typeof keyTokenSchema>;

const dragActionSchema = z.strictObject({
  kind: z.literal('drag'),
  target: observedTargetSchema,
  frameRef: externalTokenSchema,
  transformRevision: revisionSchema,
  from: pointSchema,
  to: pointSchema
});

const wheelPointSchema = z.strictObject({
  frameRef: externalTokenSchema,
  transformRevision: revisionSchema,
  x: logicalPixels,
  y: logicalPixels
});

export const semanticActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('switch_page'), target: observedTargetSchema }),
  z.strictObject({
    kind: z.literal('respond_dialog'),
    target: observedTargetSchema,
    decision: z.enum(['accept', 'dismiss']),
    promptText: boundedText.optional()
  }),
  /** Activate/click/tap a target. */
  z.strictObject({
    kind: z.literal('activate'),
    target: observedTargetSchema
  }),
  /** Type text into a target with explicit replace/append semantics. */
  z.strictObject({
    kind: z.literal('set_text'),
    target: observedTargetSchema,
    text: boundedText,
    mode: z.enum(['replace', 'append'])
  }),
  /** Select option values in a list/combobox target. */
  z.strictObject({
    kind: z.literal('select'),
    target: observedTargetSchema,
    values: z.array(z.string().min(1).max(500)).min(1).max(ACTION_SELECT_VALUES_MAX)
  }),
  /** Scroll a target along one axis by logical-pixel delta. */
  z.strictObject({
    kind: z.literal('scroll'),
    target: observedTargetSchema,
    axis: z.enum(['x', 'y']),
    delta: scrollDelta,
    at: wheelPointSchema.optional()
  }),
  /** Press a key or chord while a target holds focus. */
  z.strictObject({
    kind: z.literal('key'),
    target: observedTargetSchema,
    keys: z.array(keyTokenSchema).min(1).max(ACTION_KEYS_MAX)
  }),
  /**
   * Pointer action at explicit coordinates. Only valid against the exact
   * frame capture (`frameRef`) and coordinate transform (`transformRevision`)
   * the coordinates were read from; any resize/rotation invalidates it.
   */
  z.strictObject({
    kind: z.literal('pointer'),
    target: observedTargetSchema,
    frameRef: externalTokenSchema,
    transformRevision: revisionSchema,
    x: logicalPixels,
    y: logicalPixels,
    action: z.enum(['click', 'double_click'])
  }),
  dragActionSchema
]);
export type SemanticAction = z.infer<typeof semanticActionSchema>;

/** Incremental mouse input belongs exclusively to the authenticated human control port. */
export const humanDragSchema = dragActionSchema.extend({
  stream: z.strictObject({
    key: externalTokenSchema,
    phase: z.enum(['start', 'move', 'end', 'cancel'])
  })
});
export type HumanDragAction = z.infer<typeof humanDragSchema>;
// Trackpads supply both components of one native wheel event. Preserve its
// target and cancelability while retaining the single-axis contract for agents.
const humanWheelSchema = z.strictObject({
  kind: z.literal('scroll'),
  target: observedTargetSchema,
  axis: z.literal('y'),
  delta: scrollDelta,
  deltaX: scrollDelta,
  at: wheelPointSchema
});
export type HumanWheelAction = z.infer<typeof humanWheelSchema>;
export const humanControlActionSchema = z.union([
  semanticActionSchema,
  humanDragSchema,
  humanWheelSchema
]);
export type HumanControlAction = z.infer<typeof humanControlActionSchema>;

export type BrowserPageAction = Extract<SemanticAction, { kind: 'switch_page' | 'respond_dialog' }>;
export interface BrowserActivity {
  kind: 'read' | 'observe' | 'click' | 'drag' | 'type' | 'scroll' | 'wait' | 'workflow';
  transformRevision: number;
  fence: number;
  point?: { x: number; y: number };
}
export interface BrowserPageTab {
  media?: { audio: boolean; video: boolean };
  activity?: BrowserActivity;
  targetRef: string;
  url: string;
  title: string;
  active?: boolean;
  target?: z.infer<typeof observedTargetSchema>;
  dialog?: {
    type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
    message: string;
    defaultValue: string;
    target: z.infer<typeof observedTargetSchema>;
  };
}

/** Authorized live browser locations, including pages outside the selected conversation. */
export interface BrowserBackgroundActivity {
  resourceId: string;
  sessionIds: string[];
  pages: BrowserPageTab[];
}

/** Closed set of action kinds — mirrors the union for capability lists. */
export const semanticActionKindSchema = z.enum([
  'switch_page',
  'respond_dialog',
  'activate',
  'set_text',
  'select',
  'scroll',
  'key',
  'pointer',
  'drag'
]);
export type SemanticActionKind = z.infer<typeof semanticActionKindSchema>;

/**
 * What a model (or human-control client) submits: business parameters only.
 * Authorization, binding, lease and fence context is injected by the server
 * when it builds a trusted execution envelope — never accepted from here.
 */
export const actionRequestSchema = z.strictObject({
  action: semanticActionSchema,
  /** Bounded rationale/description; never parsed for authority. */
  intent: z.string().max(2_000).optional()
});
export type ActionRequest = z.infer<typeof actionRequestSchema>;

/** Wait precondition — a bounded, explicit condition, never unbounded sleep. */
export const waitRequestSchema = z.strictObject({
  condition: z.enum([
    'navigation_committed',
    'network_quiet',
    'target_visible',
    'target_gone',
    'value_changed',
    'download_finished'
  ]),
  target: observedTargetSchema.optional(),
  previousValue: boundedText.optional(),
  timeoutMs: z.number().int().min(100).max(60_000)
});
export type WaitRequest = z.infer<typeof waitRequestSchema>;
