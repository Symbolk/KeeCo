/**
 * @keeco/browser-use-mcp — the stateful Playwright MCP adapter (WP09 step 1).
 *
 * One BrowserDriverProvider over a resource-held McpStatefulSession: the same
 * WP02 contract suite as the Playwright SDK adapter, an audited tool
 * whitelist (catalog.ts) and honest capability subset. Composition (runtime,
 * connection approval, attachments) is injected — this package mounts
 * nothing itself.
 */

export {
  PLAYWRIGHT_MCP_PROVIDER_ID,
  McpBrowserProvider,
  type McpBrowserProviderOptions
} from './provider.js';
export {
  OPTIONAL_WHITELIST,
  REQUIRED_WHITELIST,
  validateCatalog,
  whitelistedToolNames,
  type CatalogValidation,
  type WhitelistEntry
} from './catalog.js';
export { parseSnapshot, parseTabList, type ParsedNode, type ParsedTab } from './snapshot.js';
export { decodeBoundedImage, identityTransform, type BoundedImage } from './images.js';
