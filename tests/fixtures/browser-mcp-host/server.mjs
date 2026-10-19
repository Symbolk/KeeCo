import { existsSync, statSync, writeFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

/**
 * Fake @playwright/mcp server (WP09 contract fixture) — a small page-state
 * machine exposing EXACTLY the whitelisted tool face the provider maps onto
 * (tool names, parameters and required flags recorded from the reference
 * 0.0.83 surface). The fixture is first-party and intentionally does not
 * attest production isolation.
 */

// 1x1 transparent PNG — real header, real dimensions, 70 bytes.
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export const TOOLS = {
  browser_navigate: { properties: { url: { type: 'string' } }, required: ['url'] },
  browser_snapshot: {
    properties: { target: {}, filename: {}, depth: {}, boxes: {} }
  },
  browser_take_screenshot: {
    properties: { element: {}, target: {}, type: {}, filename: {}, fullPage: {}, scale: {} }
  },
  browser_click: {
    properties: { target: {}, element: {}, doubleClick: {}, button: {}, modifiers: {} },
    required: ['target']
  },
  browser_type: {
    properties: { target: {}, text: {}, element: {}, submit: {}, slowly: {} },
    required: ['target', 'text']
  },
  browser_select_option: {
    properties: { target: {}, values: {}, element: {} },
    required: ['target', 'values']
  },
  browser_press_key: { properties: { key: {} }, required: ['key'] },
  browser_tabs: { properties: { action: {}, index: {}, url: {} }, required: ['action'] },
  browser_wait_for: { properties: { time: {}, text: {}, textGone: {} } },
  browser_file_upload: { properties: { paths: {} } },
  browser_console_messages: { properties: { level: {}, all: {}, filename: {} } },
  browser_network_requests: { properties: { static: {}, filter: {}, filename: {} } }
};

function formPage() {
  return [
    { ref: 's1e0', role: 'generic', name: undefined },
    { ref: 's1e1', role: 'heading', name: '表单' },
    { ref: 's1e2', role: 'textbox', name: '名前', value: '' },
    { ref: 's1e3', role: 'combobox', name: '色', value: '', options: ['red', 'green', 'blue'] },
    { ref: 's1e4', role: 'button', name: '提出' },
    { ref: 's1e5', role: 'link', name: '詳細' },
    { ref: 's1e6', role: 'textbox', name: 'ファイル', fileInput: true, value: '' }
  ];
}

function submittedPage() {
  return [
    { ref: 's2e0', role: 'generic', name: undefined },
    { ref: 's2e1', role: 'heading', name: '完了' },
    { ref: 's2e2', role: 'generic', name: 'ありがとう' }
  ];
}

function blankPage() {
  return [{ ref: 's0e0', role: 'generic', name: undefined }];
}

export function browserMcpServer(observe, catalog = 'normal') {
  const state = {
    url: 'about:blank',
    title: '空白',
    elements: blankPage(),
    keys: [],
    clicks: [],
    uploads: [],
    chooserOpen: false,
    navigations: 0
  };
  // The stdio child owns the page machine; the test observes it through this
  // state file (observation only — never an execution channel).
  const persist = () => {
    const target = process.env.FIXTURE_STATE;
    if (!target) return;
    try {
      writeFileSync(
        target,
        JSON.stringify({
          url: state.url,
          title: state.title,
          keys: state.keys,
          clicks: state.clicks,
          uploads: state.uploads,
          chooserOpen: state.chooserOpen,
          navigations: state.navigations
        })
      );
    } catch {
      // Observation only.
    }
  };
  const applyCatalog = (tools) => {
    if (catalog === 'missing-tool') return tools.filter((tool) => tool.name !== 'browser_wait_for');
    if (catalog === 'extra-required')
      return tools.map((tool) =>
        tool.name === 'browser_click'
          ? { ...tool, inputSchema: { ...tool.inputSchema, required: ['target', 'force'] } }
          : tool
      );
    return tools;
  };
  const server = new Server(
    { name: 'playwright-mcp-fixture', version: '0.0.83' },
    { capabilities: { tools: {} } }
  );
  server.setRequestHandler('tools/list', async () => ({
    tools: applyCatalog(
      Object.entries(TOOLS).map(([name, schema]) => ({
        name,
        description: `fixture ${name}`,
        inputSchema: { type: 'object', ...schema }
      }))
    )
  }));
  const find = (ref) => state.elements.find((element) => element.ref === ref);
  const text = (value) => ({ content: [{ type: 'text', text: value }] });
  const toolError = (value) => ({ ...text(value), isError: true });
  server.setRequestHandler('tools/call', async (request) => {
    observe?.(request);
    const name = request.params.name;
    const args = request.params.arguments ?? {};
    if (name === 'browser_navigate') {
      state.url = String(args.url);
      state.navigations += 1;
      state.title = state.url.endsWith('/form') ? 'フォーム' : 'ページ';
      state.elements = state.url.endsWith('/form') ? formPage() : blankPage();
      state.chooserOpen = false;
      persist();
      return text(`Navigated to ${state.url}`);
    }
    if (name === 'browser_snapshot') {
      const lines = [];
      for (const [index, element] of state.elements.entries()) {
        const indent = index === 0 ? '' : '  ';
        const role = element.role;
        const namePart = element.name === undefined ? '' : ` "${element.name}"`;
        const valuePart = element.value ? ` [value=${element.value}]` : '';
        lines.push(`${indent}- ${role}${namePart} [ref=${element.ref}]${valuePart}`);
      }
      return text(lines.join('\n'));
    }
    if (name === 'browser_take_screenshot')
      return {
        content: [
          { type: 'image', mimeType: 'image/png', data: TINY_PNG_BASE64 },
          { type: 'text', text: `screenshot ${state.url}` }
        ]
      };
    if (name === 'browser_click') {
      const element = find(String(args.target));
      if (!element) return toolError(`element not found: ${args.target}`);
      if (element.fileInput) {
        state.chooserOpen = true;
        persist();
        return text('file chooser opened');
      }
      state.clicks.push(element.name ?? element.ref);
      if (element.role === 'button' && element.name === '提出') state.elements = submittedPage();
      persist();
      return text(`clicked ${element.name ?? element.ref}`);
    }
    if (name === 'browser_type') {
      const element = find(String(args.target));
      if (!element) return toolError(`element not found: ${args.target}`);
      if (element.role !== 'textbox') return toolError(`not typable: ${element.role}`);
      element.value = String(args.text);
      persist();
      return text(`typed into ${element.name}`);
    }
    if (name === 'browser_select_option') {
      const element = find(String(args.target));
      if (!element) return toolError(`element not found: ${args.target}`);
      if (!element.options) return toolError(`not selectable: ${element.role}`);
      const values = args.values;
      if (!Array.isArray(values) || values.some((value) => !element.options.includes(value)))
        return toolError('unknown option');
      element.value = values.join(',');
      persist();
      return text(`selected ${element.value}`);
    }
    if (name === 'browser_press_key') {
      state.keys.push(String(args.key));
      persist();
      return text(`pressed ${args.key}`);
    }
    if (name === 'browser_tabs') {
      if (args.action !== 'list') return toolError(`action unsupported in fixture: ${args.action}`);
      return text(JSON.stringify([{ index: 0, active: true, url: state.url, title: state.title }]));
    }
    if (name === 'browser_wait_for') {
      const surface = () =>
        [
          state.url,
          state.title,
          ...state.elements.flatMap((element) => [element.name, element.value])
        ]
          .filter((part) => typeof part === 'string')
          .join('\n');
      if (args.text !== undefined)
        return surface().includes(String(args.text))
          ? text(`text found: ${args.text}`)
          : toolError(`timeout waiting for text: ${args.text}`);
      if (args.textGone !== undefined)
        return surface().includes(String(args.textGone))
          ? toolError(`text still present: ${args.textGone}`)
          : text(`text gone: ${args.textGone}`);
      return toolError('fixture requires text or textGone');
    }
    if (name === 'browser_file_upload') {
      if (!state.chooserOpen) return toolError('no file chooser is open');
      state.chooserOpen = false;
      const paths = Array.isArray(args.paths) ? args.paths : [];
      if (paths.length === 0) return text('file chooser cancelled');
      const path = String(paths[0]);
      // Fidelity check: the staged temp file must actually exist when the
      // server reads it — a fake path never uploads.
      if (!existsSync(path)) return toolError(`upload path missing on host: ${path}`);
      const size = statSync(path).size;
      state.uploads.push({ path, size });
      persist();
      return text(`uploaded ${size} bytes`);
    }
    if (name === 'browser_console_messages')
      return text(['console: page-log-1', 'console: page-log-2'].join('\n'));
    if (name === 'browser_network_requests')
      return text(['network: GET /form 200', 'network: POST /api 204'].join('\n'));
    return toolError(`unknown tool: ${name}`);
  });
  return { server, state };
}

// stdio serving entry — `serveStdio` constructs the factory ONCE per
// connection, so the page machine lives for the child's whole lifetime: the
// stateful shape the resource owner holds. (HTTP `createMcpHandler` is
// per-request/stateless by design — the same reason the real @playwright/mcp
// browser server runs as a stdio child.)
if (process.argv[2] === 'stdio')
  serveStdio(() => browserMcpServer(undefined, process.env.FIXTURE_CATALOG ?? 'normal').server);
