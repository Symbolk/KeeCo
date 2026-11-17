import { z } from 'zod';
import type { Page } from 'playwright';
import { callWebMcp, webOperations, type webPageCatalog } from './klein-web-mcp.js';

const label = z.string().min(1).max(240);
const expectations = z
  .strictObject({ header: label.optional(), rowCell: label.optional() })
  .refine((value) => value.header !== undefined || value.rowCell !== undefined);

export const pageTrialRequest = z.strictObject({
  compiledPluginId: z.uuidv7(),
  resourceId: z.uuidv7(),
  action: z.enum(webOperations),
  arguments: z.record(z.string(), z.string()).default({}),
  expect: expectations.optional()
});

const observedPage = z.object({
  path: z.string(),
  title: z.string(),
  menus: z.array(z.string()),
  fields: z.array(z.string()),
  buttons: z.array(z.string()),
  headers: z.array(z.string()),
  rows: z.array(z.array(z.string())),
  status: z.literal('needs_input').optional(),
  message: z.string().optional()
});

/** A trial records only evidence for the admitted tab, action and assertions. */
export async function trialPageOperation(
  page: Page,
  request: z.infer<typeof pageTrialRequest>,
  artifactDigest: string,
  graph: z.infer<typeof webPageCatalog>,
  check: () => Promise<void>
) {
  await check();
  const target = new URL(page.url());
  if (!['http:', 'https:'].includes(target.protocol)) throw Error('plugin_browser_origin_invalid');
  const state = observedPage.parse(
    await callWebMcp(page, request.action, request.arguments, graph, check)
  );
  const { header, rowCell } = request.expect ?? {};
  const matchedRow = rowCell ? state.rows.find((row) => row.includes(rowCell)) : undefined;
  const checks = [
    ...(header ? [{ header, matched: state.headers.includes(header) }] : []),
    ...(rowCell
      ? [{ rowCell, matched: !!matchedRow, ...(matchedRow ? { row: matchedRow } : {}) }]
      : [])
  ];
  const status =
    state.status ??
    (checks.length === 0 ? 'observed' : checks.every((test) => test.matched) ? 'passed' : 'failed');
  return {
    compiledPluginId: request.compiledPluginId,
    artifactDigest,
    resourceId: request.resourceId,
    origin: target.origin,
    operation: request.action,
    status,
    checks,
    observation: {
      ...state,
      observedRowCount: state.rows.length,
      rows: state.rows.slice(0, 10)
    }
  };
}
