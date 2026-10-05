// A2UI 0.12 uses Zod 3; keep its SDK-compatible schema at this boundary.
import { z } from 'zod-a2ui';

/** Application catalog, not an A2UI basic-catalog component. The Chart API
 * follows A2UI's authoring-components example; bar/line are KeeCo additions. */
export const sessionA2uiCatalogId = 'urn:keeco:a2ui:catalog:session:v1';
export const sessionChartDataSchema = z
  .array(
    z
      .object({
        label: z.string().max(500),
        value: z.number().finite()
      })
      .strict()
  )
  .max(1000);
export const sessionChartApi = {
  name: 'Chart',
  schema: z
    .object({
      type: z.enum(['bar', 'line', 'pie', 'doughnut']),
      title: z.string().max(500).optional(),
      chartData: z.union([
        sessionChartDataSchema,
        z.object({ path: z.string().startsWith('/').max(1000) }).strict()
      ])
    })
    .strict()
};
