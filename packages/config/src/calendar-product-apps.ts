import { z } from 'zod';

/** Public native-client metadata only; confidential apps belong to the authorization service. */
export const calendarProductAppsSchema = z.strictObject({
  google: z
    .strictObject({
      clientId: z.string().regex(/^[A-Za-z0-9_-]{5,200}\.apps\.googleusercontent\.com$/)
    })
    .optional(),
  outlook: z.strictObject({ clientId: z.string().uuid() }).optional()
});
export type CalendarProductApps = z.infer<typeof calendarProductAppsSchema>;

// Release-owned registrations. Populate only after the product owner supplies verified IDs.
// Shipped in the backend package, so existing installations need no user configuration.
// An absent registration must remain unavailable; never ship a fixture or another product's ID.
const bundledCalendarProductApps: CalendarProductApps = {};

export function resolveCalendarProductApps(overrides?: CalendarProductApps): CalendarProductApps {
  return calendarProductAppsSchema.parse({ ...bundledCalendarProductApps, ...overrides });
}
