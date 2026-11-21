/** Browser module: tools, Cordis lifecycle, service, router, MCP adapter and Playwright driver live in this directory. Private build units preserve driver isolation. */
export {
  BROWSER_TOOL_WHITELIST,
  createBrowserUseToolAccess,
  type BrowserToolContext,
  type BrowserToolSpec,
  type ToolInvoke,
  type ToolSideEffect
} from './tools.js';
export {
  BROWSER_USE_PLUGIN_ID,
  defineBrowserUsePlugin,
  type BrowserUsePlugin,
  type BrowserUsePluginDeps
} from './plugin.js';
export {
  BROWSER_USE_CORDIS_PLUGIN,
  BrowserUseHost,
  createBrowserUseCordisPlugin
} from './cordis.js';

export * from '@keeco/browser-use';
