import { z } from 'zod';

/** Local presentation preferences, never an account, grant or execution state. */
export const desktopCompanionPreferencesSchema = z.object({
  enabled: z.boolean().default(true),
  /** Read only legacy preference, consumed after the account pause is persisted. */
  quiet: z.boolean().default(false),
  anchor: z
    .object({
      x: z.number().int().min(-100000).max(100000),
      y: z.number().int().min(-100000).max(100000)
    })
    .optional()
});
export type DesktopCompanionPreferences = z.infer<typeof desktopCompanionPreferencesSchema>;
export interface DesktopCompanionState {
  enabled: boolean;
  quiet: boolean;
}
export type DesktopCompanionMenuAction = 'open' | 'settings' | 'hide';
const sessionRoute =
  /^\/session\/(?:companion|[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\?(?:highlightItem=[A-Za-z0-9%:_-]{1,180}|meeting=1))?$/;
const agendaRoute =
  /^\/session\/agenda(?:\?event=[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?$/;
export const desktopCompanionCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['show', 'hide']) }).strict(),
  z
    .object({
      action: z.literal('drag'),
      phase: z.enum(['start', 'move', 'end', 'cancel']),
      x: z.number().finite().min(-100000).max(100000),
      y: z.number().finite().min(-100000).max(100000)
    })
    .strict(),
  z
    .object({ action: z.literal('move'), direction: z.enum(['left', 'right', 'up', 'down']) })
    .strict(),
  z
    .object({
      action: z.literal('open'),
      route: z
        .string()
        .max(300)
        .refine(
          (value) =>
            value === '/settings/companion' ||
            value === '/session' ||
            value === '/' ||
            value === '/?homeTab=todos' ||
            sessionRoute.test(value) ||
            agendaRoute.test(value)
        )
    })
    .strict()
]);
export type DesktopCompanionCommand = z.infer<typeof desktopCompanionCommandSchema>;
