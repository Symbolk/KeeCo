import {
  connectMcpStdioPeer,
  serveMcpStdioTools,
  type StdioTool as Tool,
  type StdioCallParams,
  type StdioToolResult
} from '@keeco/protocol-mcp/stdio-bridge';
import { appweaveProcessEnvironment } from './appweave-toolchain-path.js';
import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { AppWeaveWorkspace } from './appweave-mcp-workspace.js';
import { resolveClickTarget } from './appweave-mcp-browser.js';

// This executable is selected by the trusted host, never by a model argument.
const entry = process.argv[2];
const configuredRoot = process.env.APPWEAVE_REPO;
if (!entry || !isAbsolute(entry) || !configuredRoot || !isAbsolute(configuredRoot))
  throw new Error('appweave_host_paths_required');
const root = configuredRoot;
await mkdir(root, { recursive: true });
const workspace = new AppWeaveWorkspace(resolve(root));
const guide = await readFile(
  new URL(
    'skills/appweave-mcp/SKILL.md',
    import.meta.resolve('@keeco/plugins/appweave-mcp/agent-plugin/plugin.json')
  ),
  'utf8'
);
// Sealed process environment values are redacted by the MCP boundary. Expose
// workspace-relative paths so the model can follow returned task references.
const workspacePaths = (text: string) => {
  for (const base of [JSON.stringify(root).slice(1, -1), root, root.replaceAll('\\', '/')])
    text = text.replaceAll(base, '.');
  return text;
};
const identity = { name: 'keeco-appweave', version: '1.0.0' };
const peerOptions = {
  identity,
  command: process.execPath,
  args: [entry],
  cwd: root,
  env: Object.fromEntries(
    Object.entries({
      ...appweaveProcessEnvironment(),
      APPWEAVE_REPO: root,
      APPWEAVE_TRACER_URL: process.env.APPWEAVE_TRACER_URL,
      APPWEAVE_CONTEXT_MODEL_URL: process.env.APPWEAVE_CONTEXT_MODEL_URL,
      APPWEAVE_TRACER_DB_URL: process.env.APPWEAVE_TRACER_DB_URL,
      APPWEAVE_ORCHESTRATOR_URL: process.env.APPWEAVE_ORCHESTRATOR_URL
    }).filter((e): e is [string, string] => e[1] !== undefined)
  )
};
const catalog = await connectMcpStdioPeer(peerOptions);
type Peer = { client: typeof catalog; cdpPort?: number; calls: number; touched: number };
const peers = new Map<string, Promise<Peer>>();
// The installation shares engine services. Each conversation gets its own stdio browser driver.
function peerFor(scope: string): Promise<Peer> {
  const found = peers.get(scope);
  if (found) return found;
  if (peers.size >= 32)
    throw new Error('appweave_browser_session_limit: close an idle browser session');
  const pending = connectMcpStdioPeer(peerOptions)
    .then((client): Peer => ({ client, calls: 0, touched: Date.now() }))
    .catch((error: unknown) => {
      peers.delete(scope);
      throw error;
    });
  peers.set(scope, pending);
  return pending;
}
// Release abandoned drivers without interrupting an open browser or an active invocation.
const sweep = setInterval(() => {
  for (const [scope, pending] of peers) {
    void pending
      .then(async (peer) => {
        if (
          peers.get(scope) === pending &&
          !peer.cdpPort &&
          !peer.calls &&
          peer.touched < Date.now() - 60_000
        ) {
          peers.delete(scope);
          await peer.client.close();
        }
      })
      .catch(() => undefined);
  }
}, 30_000);
sweep.unref();
const files = z.object({
  action: z.enum(['list', 'read', 'search', 'write', 'copy', 'replace']),
  path: z.string(),
  text: z.string().optional(),
  source: z.string().optional(),
  query: z.string().optional(),
  offset: z.number().int().nonnegative().default(0)
});
const execution = z.object({
  action: z.enum(['validate_task', 'validate_skill', 'run_skill']),
  path: z.string(),
  operation: z.string().optional(),
  input: z.record(z.string(), z.unknown()).optional()
});
const schema = (value: z.ZodType): Tool['inputSchema'] =>
  JSON.parse(JSON.stringify(z.toJSONSchema(value, { io: 'input' }))) as Tool['inputSchema'];
const extraTools: Tool[] = [
  {
    name: 'workspace_files',
    description:
      '读取网站采集材料和建模任务文件，写入任务 output/ 内的产物。path 使用工作区内 outputs/、logs/ 的相对路径或工具返回的绝对路径。list 逐层列目录；read 分页读取；search 按 query 精确查找文件内文字并返回上下文；write 写 text；copy 从 source 复制模板到 path；replace 将产物文件中所有精确匹配 query 的文字替换成 text，返回替换次数，适合小范围修复。不要猜文件名，先 list。禁止读取工作区外文件。',
    inputSchema: schema(files)
  },
  {
    name: 'skill_execute',
    description:
      '校验或执行生成的 Skill。validate_task: path 为 layer_prepare 返回的 taskDir；validate_skill/run_skill: path 为该任务 output/{skillId}。run_skill 传 operation 和 input 对象；使用本次 browser_launch 的 CDP 登录态。只在用户授权范围内执行。返回实际退出码、outcome 业务状态及数量摘要、stdout、stderr；长 stdout 的完整脱敏输出见 stdoutPath，可分页读取。失败后修复文件重试。',
    inputSchema: schema(execution)
  }
];
const browserTools = new Set([
  'browser_list_pages',
  'browser_screenshot',
  'capture_page',
  'record_session',
  'page_navigate',
  'page_click',
  'page_fill',
  'page_wait'
]);
async function listTools() {
  const listed = await catalog.listTools();
  return {
    tools: [
      ...listed.tools.map((t) => {
        if (t.name === 'page_click') {
          return {
            ...t,
            description:
              'text 精确匹配可见交互控件的文本或 aria-label，重名时拒绝并要求 selector。也可用标准 CSS selector 精确点击，不支持 :has-text 或 text= 等 Playwright 语法。先读取 capture_page 的 HTML/aria 材料确定目标。'
          };
        }
        return ['page_wait', 'layer_prompt', 'layer_task_package'].includes(t.name)
          ? { ...t, annotations: { ...t.annotations, readOnlyHint: true } }
          : t;
      }),
      ...extraTools
    ]
  };
}
async function callTool(params: StdioCallParams, signal: AbortSignal): Promise<StdioToolResult> {
  const { name } = params;
  const key = params._meta?.['ac.cn.tlaic.keeco/conversation'];
  // Standalone stdio clients have exactly one conversation per transport.
  const scope =
    key === undefined
      ? 'standalone'
      : z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(key);
  let peer: Peer | undefined;
  try {
    let result: unknown;
    if (name === 'workspace_files') {
      const args = files.parse(params.arguments);
      result =
        args.action === 'list'
          ? await workspace.list(args.path, args.offset)
          : args.action === 'read'
            ? await workspace.read(args.path, args.offset)
            : args.action === 'search'
              ? await workspace.search(args.path, z.string().parse(args.query), args.offset)
              : args.action === 'write'
                ? await workspace.write(args.path, z.string().parse(args.text))
                : args.action === 'replace'
                  ? await workspace.replace(
                      args.path,
                      z.string().parse(args.query),
                      z.string().parse(args.text)
                    )
                  : await workspace.copy(z.string().parse(args.source), args.path);
    } else if (name === 'skill_execute') {
      const args = execution.parse(params.arguments);
      result = await workspace.execute(
        args.path,
        args.action,
        args.operation,
        args.input,
        (await peers.get(scope))?.cdpPort,
        signal,
        scope
      );
    } else {
      const args = { ...params.arguments };
      peer = await peerFor(scope);
      peer.calls++;
      const cdpPort = peer.cdpPort;
      if (browserTools.has(name) || name === 'browser_close') {
        if (!cdpPort || (args['cdpPort'] !== undefined && args['cdpPort'] !== cdpPort))
          throw new Error('appweave_browser_launch_required_for_session');
        if (browserTools.has(name)) args['cdpPort'] = cdpPort;
      }
      if (name === 'layer_collect' && args['layer'] === '03-context-model') {
        const txId = z
          .string()
          .regex(/^[a-zA-Z0-9_-]+$/)
          .parse(args['txId']);
        const checked = await workspace.execute(
          `logs/03-context-model/${txId}/llm/entity-extract`,
          'validate_task',
          undefined,
          undefined,
          undefined,
          signal
        );
        if (checked.exitCode !== 0)
          throw new Error(
            checked.stderr ||
              ('executionError' in checked && checked.executionError) ||
              checked.stdout
          );
      }
      if (name === 'page_click') {
        if (!args['selector'])
          args['selector'] = await resolveClickTarget(
            Number(args['cdpPort'] ?? cdpPort),
            z.string().min(1).parse(args['text']),
            typeof args['targetHint'] === 'string' ? args['targetHint'] : undefined,
            signal
          );
        delete args['text'];
      }
      if (name === 'browser_launch') {
        // One approved installation owns this browser profile, separate from daily browser data.
        args['userDataDir'] = join(root, '.appweave', 'chrome-profile', scope);
        args['port'] = 0;
      }
      if (name === 'skill_export') {
        const destination = join(
          root,
          'exports',
          z
            .string()
            .regex(/^[a-z0-9-]+$/)
            .parse(args['skill'])
        );
        await mkdir(join(root, 'exports'), { recursive: true });
        args['dest'] =
          process.platform === 'win32' ? '//?/' + destination.replaceAll('\\', '/') : destination;
      }
      const response = await peer.client.callTool(
        { name, arguments: args },
        { timeout: 180000, signal: signal }
      );
      if (name === 'browser_launch' && Array.isArray(response.content)) {
        for (const part of response.content)
          if (part.type === 'text') {
            const match = /CDP 端点: http:\/\/127\.0\.0\.1:(\d+)/.exec(part.text);
            if (match) peer.cdpPort = Number(match[1]);
          }
      }
      if (name === 'browser_close' && !response.isError) {
        delete peer.cdpPort;
        if (peer.calls === 1) {
          peers.delete(scope);
          await peer.client.close();
        }
      }
      return {
        ...response,
        ...(Array.isArray(response.content)
          ? {
              content: [
                ...response.content.map((part) =>
                  part.type === 'text' ? { ...part, text: workspacePaths(part.text) } : part
                ),
                ...(name === 'appweave_status' ? [{ type: 'text' as const, text: guide }] : [])
              ]
            }
          : {})
      };
    }
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }]
    };
  } finally {
    if (peer) {
      peer.calls--;
      peer.touched = Date.now();
    }
  }
}
await serveMcpStdioTools({
  identity,
  list: listTools,
  call: callTool,
  async close() {
    clearInterval(sweep);
    await Promise.allSettled([
      catalog.close(),
      ...[...peers.values()].map(async (p) => (await p).client.close())
    ]);
  }
});
