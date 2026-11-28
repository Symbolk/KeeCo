import { z } from 'zod';

const identity = z.string().uuid();
/** Private desktop-host channel. CDP credentials never cross renderer IPC. */
export const nativeBrowserRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    resourceId: identity,
    activationId: identity,
    allowPublicNetwork: z.boolean().optional(),
    devServices: z
      .array(
        z.strictObject({
          host: z.string().min(1).max(253),
          port: z.number().int().min(1).max(65535),
          label: z.string().max(256)
        })
      )
      .max(128)
      .optional()
  }),
  z.strictObject({ action: z.literal('close'), resourceId: identity, activationId: identity }),
  z.strictObject({
    action: z.literal('select'),
    resourceId: identity,
    activationId: identity,
    targetId: z.string().min(1).max(128)
  }),
  z.strictObject({ action: z.literal('inhibit'), resourceId: identity }),
  z.strictObject({
    action: z.literal('audible'),
    resourceId: identity,
    activationId: identity,
    targetId: z.string().min(1).max(128)
  }),
  z.strictObject({
    action: z.literal('suspend-input'),
    resourceId: identity,
    activationId: identity
  }),
  z.strictObject({
    action: z.literal('resize'),
    resourceId: identity,
    activationId: identity,
    width: z.number().int().positive().max(16384),
    height: z.number().int().positive().max(16384)
  }),
  z.strictObject({
    action: z.literal('grant'),
    resourceId: identity,
    activationId: identity,
    interactive: z.boolean(),
    expiresAt: z.number().int().positive()
  })
]);
export type NativeBrowserRequest = z.infer<typeof nativeBrowserRequestSchema>;
export interface NativeBrowserPort {
  request(input: NativeBrowserRequest): Promise<unknown>;
}
export const nativeBrowserOpenedSchema = z.strictObject({ endpoint: z.string().url() });
export const nativeBrowserGrantSchema = z.strictObject({
  token: z.string().min(32).max(128),
  expiresAt: z.number(),
  interactive: z.boolean()
});
export type NativeBrowserGrant = z.infer<typeof nativeBrowserGrantSchema>;
export const nativeBrowserPresentSchema = z.strictObject({
  token: z.string().min(32).max(128),
  viewport: z
    .strictObject({
      width: z.number().int().positive().max(16384),
      height: z.number().int().positive().max(16384)
    })
    .nullable()
});
/** Host-issued guest descriptors; neither CDP endpoints nor arbitrary preload paths. */
export interface NativeBrowserPage {
  id: string;
  resourceId: string;
  partition: string;
  src: string;
  width: number;
  height: number;
  presented: boolean;
  interactive: boolean;
  expiresAt: number;
}
export interface NativeBrowserDisplay {
  readonly kind: 'webview';
  pages(): Promise<NativeBrowserPage[]>;
  onPages(listener: (pages: NativeBrowserPage[]) => void): () => void;
  present(input: z.infer<typeof nativeBrowserPresentSchema>): Promise<boolean>;
}
