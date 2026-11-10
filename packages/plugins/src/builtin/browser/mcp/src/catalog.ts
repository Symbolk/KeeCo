/**
 * Tool whitelist for the Playwright MCP provider (WP09, design §6/L173).
 *
 * The provider NEVER forwards the whole upstream catalog: it maps the WP02
 * semantic contracts onto a fixed, audited subset of @playwright/mcp tools and
 * refuses to open a resource when the served catalog does not match. This is
 * the "受信 Playwright MCP provider，不把全部上游工具无条件暴露" rule — an
 * upstream update that renames a tool, demands a new required parameter or
 * drops one fails the open honestly instead of degrading into silent
 * approximations.
 *
 * Precision is applied where correctness demands it and tolerance where it is
 * safe:
 * - every parameter our mapping SENDS must exist in the served schema, and
 * - every parameter the served schema REQUIRES must be one this provider
 *   knows how to provide;
 * - extra OPTIONAL served parameters are tolerated (we never send them, so
 *   they cannot change what an action means).
 *
 * The upstream tool surface this whitelist is recorded against is
 * `@playwright/mcp` 0.0.83 (reference-only, scripts/interaction/driver-
 * manifest.json); real-server verification is a separate gate.
 */

import type { McpTool } from '@keeco/protocol-mcp';

/** One whitelisted tool and the parameter contract our mapping relies on. */
export interface WhitelistEntry {
  readonly tool: string;
  /** Parameters this provider's mapping always sends — must exist in the served schema. */
  readonly required: readonly string[];
  /** Everything the served tool may declare — a served REQUIRED outside this set refuses the open. */
  readonly accepted: readonly string[];
}

/**
 * Tools the provider maps and therefore demands: navigation, snapshot,
 * screenshot, element activation, typing, selection, key press, tab listing,
 * bounded wait and file upload. Coordinate tools (browser_mouse_*_xy and
 * friends) are deliberately NOT whitelisted: the WP02 pointer/drag/scroll
 * contracts carry frame-relative coordinate semantics the ref-based MCP tool
 * face cannot express faithfully — those action kinds stay honestly
 * unsupported on this provider.
 */
export const REQUIRED_WHITELIST: readonly WhitelistEntry[] = [
  { tool: 'browser_navigate', required: ['url'], accepted: ['url'] },
  {
    tool: 'browser_snapshot',
    required: [],
    accepted: ['target', 'filename', 'depth', 'boxes']
  },
  {
    tool: 'browser_take_screenshot',
    required: [],
    accepted: ['element', 'target', 'type', 'filename', 'fullPage', 'scale']
  },
  {
    tool: 'browser_click',
    required: ['target'],
    accepted: ['target', 'element', 'doubleClick', 'button', 'modifiers']
  },
  {
    tool: 'browser_type',
    required: ['target', 'text'],
    accepted: ['target', 'text', 'element', 'submit', 'slowly']
  },
  {
    tool: 'browser_select_option',
    required: ['target', 'values'],
    accepted: ['target', 'values', 'element']
  },
  { tool: 'browser_press_key', required: ['key'], accepted: ['key'] },
  { tool: 'browser_tabs', required: ['action'], accepted: ['action', 'index', 'url'] },
  { tool: 'browser_wait_for', required: [], accepted: ['time', 'text', 'textGone'] },
  { tool: 'browser_file_upload', required: [], accepted: ['paths'] }
];

/**
 * Optional conveniences: diagnostics() uses them when the server serves them
 * compatibly; absence or incompatibility degrades that ONE method to honest
 * empties — it never blocks resource open.
 */
export const OPTIONAL_WHITELIST: readonly WhitelistEntry[] = [
  { tool: 'browser_console_messages', required: [], accepted: ['level', 'all', 'filename'] },
  { tool: 'browser_network_requests', required: [], accepted: ['static', 'filter', 'filename'] }
];

/** Result of validating a served catalog against the whitelist. */
export interface CatalogValidation {
  /** Names of required tools the catalog does not serve at all. */
  readonly missing: readonly string[];
  /** Required tools whose served schema violates the parameter contract. */
  readonly invalid: readonly string[];
  /** Optional tools verified compatible (diagnostics may use them). */
  readonly diagnosticsTools: ReadonlySet<string>;
}

/** Names of tools this provider will send to (superset of every entry above). */
export function whitelistedToolNames(): Set<string> {
  return new Set([...REQUIRED_WHITELIST, ...OPTIONAL_WHITELIST].map((entry) => entry.tool));
}

/**
 * Validate the freshly listed served catalog (R08.6 discipline: the whitelist
 * is checked against what the server exposes RIGHT NOW, at session open).
 */
export function validateCatalog(tools: readonly McpTool[]): CatalogValidation {
  const served = new Map(tools.map((tool) => [tool.name, tool]));
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const entry of REQUIRED_WHITELIST) {
    const tool = served.get(entry.tool);
    if (!tool) {
      missing.push(entry.tool);
      continue;
    }
    if (!schemaAccepts(tool, entry)) invalid.push(entry.tool);
  }
  const diagnosticsTools = new Set<string>();
  for (const entry of OPTIONAL_WHITELIST) {
    const tool = served.get(entry.tool);
    if (tool && schemaAccepts(tool, entry)) diagnosticsTools.add(entry.tool);
  }
  return { missing, invalid, diagnosticsTools };
}

function schemaAccepts(tool: McpTool, entry: WhitelistEntry): boolean {
  const schema = tool.inputSchema;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
  const properties = schema.properties;
  if (properties === undefined) {
    // No declared properties but our mapping sends some — not acceptable.
    return entry.required.length === 0;
  }
  if (properties === null || typeof properties !== 'object' || Array.isArray(properties))
    return false;
  const declared = new Set(Object.keys(properties));
  for (const name of entry.required) if (!declared.has(name)) return false;
  const servedRequired = schema.required;
  if (servedRequired !== undefined) {
    if (!Array.isArray(servedRequired)) return false;
    const accepted = new Set(entry.accepted);
    for (const name of servedRequired)
      if (typeof name !== 'string' || !accepted.has(name)) return false;
  }
  return true;
}
