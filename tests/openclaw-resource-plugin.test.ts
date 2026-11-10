import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openClawResourcePlugin } from '../packages/plugins/src/builtin/external-agents/openclaw-resource-plugin.js';
import { openClawOutcomeConfirmed } from '../packages/plugins/src/builtin/external-agents/openclaw-host.js';
import { workspaceMcp } from '../packages/plugins/src/builtin/external-agents/workspace-mcp.js';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('routes native file tools through the authorized MCP port, waits for approval and blocks other tools', async () => {
  let approve!: () => void;
  const decision = new Promise<void>((resolve) => {
    approve = resolve;
  });
  let content = 'before';
  const write = vi.fn(async (_path: string, text: string) => {
    await decision;
    content = text;
  });
  const server = await workspaceMcp(
    { read: async () => content, write },
    new AbortController().signal
  );
  cleanup.push(server.close);
  const root = await mkdtemp(join(tmpdir(), 'keeco-openclaw-plugin-'));
  cleanup.push(() => rm(root, { force: true, recursive: true }));
  const outcomePath = join(root, 'outcome.json');
  const tools = new Map<string, { execute(id: string, params: unknown): Promise<unknown> }>();
  const hooks = new Map<
    string,
    (event: Record<string, unknown>, context: Record<string, unknown>) => unknown
  >();
  const plugin = await import(
    `data:text/javascript;base64,${Buffer.from(openClawResourcePlugin).toString('base64')}`
  );
  plugin.default.register({
    pluginConfig: { url: server.url, token: server.secret, outcomePath },
    registerTool: (tool: {
      name: string;
      execute(id: string, params: unknown): Promise<unknown>;
    }) => tools.set(tool.name, tool),
    on: (
      name: string,
      hook: (event: Record<string, unknown>, context: Record<string, unknown>) => unknown
    ) => hooks.set(name, hook)
  });
  expect(hooks.get('before_tool_call')!({ toolName: 'exec' }, {})).toMatchObject({ block: true });
  expect(hooks.get('before_tool_call')!({ toolName: 'keeco_write_file' }, {})).toBeUndefined();
  const result = tools
    .get('keeco_write_file')!
    .execute('external-tool-id', { path: 'test.ts', content: 'after' });
  await expect.poll(() => write.mock.calls.length).toBe(1);
  expect(content).toBe('before');
  approve();
  await expect(result).resolves.toMatchObject({ content: [{ type: 'text' }] });
  expect(content).toBe('after');
  const sessionKey = 'agent:main:a2a:default:direct:keeco:context-1';
  await hooks.get('agent_end')!(
    {
      success: false,
      runId: 'external-run',
      error: 'secret diagnostic',
      messages: ['private text']
    },
    { sessionKey }
  );
  const outcome = JSON.parse(await readFile(outcomePath, 'utf8'));
  expect(outcome).toEqual({ success: false, sessionKey, runId: 'external-run' });
  expect(openClawOutcomeConfirmed(outcome, 'main', 'context-1')).toBe(false);
  expect(openClawOutcomeConfirmed({ ...outcome, success: true }, 'main', 'context-2')).toBe(false);
  expect(openClawOutcomeConfirmed({ ...outcome, success: true }, 'main', 'context-1')).toBe(true);
});
