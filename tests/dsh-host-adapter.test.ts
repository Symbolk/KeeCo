import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Context, type Plugin } from '@keeco/cordis';
import { SystemPrompt } from '@keeco/harness/runtime/context';
import { ToolRuntime } from '@keeco/harness/runtime/tools';
import { buildHostPluginTarget } from '../packages/plugins/src/compatibility/dsh/host-target.js';

const code = `import { defineTool } from '@deepseek-ai/dsh-tools';
export const inject = ['tools'];
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'compatible.double', description: 'Double a value',
    parameters: { value: { type: 'number' } },
    output: { schema: { type: 'number' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
    execute: async ({ value }, exec) => { exec.signal.throwIfAborted(); return value * 2; }
  }));
}`;
function files(script = code) {
  return [
    {
      path: 'package.json',
      content: Buffer.from(
        JSON.stringify({
          name: '@example/dsh-tool',
          version: '1.0.0',
          type: 'module',
          exports: './index.js',
          peerDependencies: {
            '@deepseek-ai/cordis': '4.1.0',
            '@deepseek-ai/dsh-tools': '0.2.2-rc.3'
          },
          dsh: { bundle: { patch: './cordis.patch.yml' } }
        })
      )
    },
    { path: 'index.js', content: Buffer.from(script) },
    {
      path: 'cordis.patch.yml',
      content: Buffer.from('- insert:\n    - id: double\n      name: "@example/dsh-tool"\n')
    }
  ];
}
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('versioned DSH Host target', () => {
  it('executes a DSH tool through KeeCo ToolRuntime and releases its registration with the Fiber', async () => {
    const built = buildHostPluginTarget({
      files: files(),
      target: 'keeco',
      name: '@example/keeco-tool',
      version: '1.0.0'
    });
    expect(built.findings).toEqual([]);
    expect(built.targetDigest).not.toBe(built.sourceDigest);
    await mkdir(resolve('.local'), { recursive: true });
    const directory = await mkdtemp(resolve('.local/dsh-host-test-'));
    roots.push(directory);
    for (const file of built.files) await writeFile(join(directory, file.path), file.content);
    const module = (await import(pathToFileURL(join(directory, 'index.js')).href)) as Plugin.Object;
    const root = new Context();
    try {
      await root.plugin(SystemPrompt, { includeHarnessIdentity: false });
      await root.plugin(ToolRuntime);
      const fiber = await root.plugin(module);
      expect(root.tools.schemas().map((tool) => tool.name)).toContain('compatible.double');
      const denied = await root.tools.execute({
        name: 'compatible.double',
        arguments: { value: 21 },
        callId: 'dsh-adapter-denied' as never,
        signal: new AbortController().signal
      });
      expect(denied).toMatchObject({
        isError: true,
        error: { message: 'tool_approval_unavailable' }
      });
      root.provide('approval', {
        check: async (execution) =>
          execution.name === 'compatible.double'
            ? { kind: 'allow' as const }
            : { kind: 'deny' as const, reason: 'outside test grant' },
        request: async () => {
          throw new Error('Unexpected interactive approval');
        }
      });
      const result = await root.tools.execute({
        name: 'compatible.double',
        arguments: { value: 21 },
        callId: 'dsh-adapter-call' as never,
        signal: new AbortController().signal
      });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      expect(result.content).toEqual([{ type: 'text', text: '42' }]);
      await fiber.dispose();
      expect(root.tools.get('compatible.double')).toBeUndefined();
    } finally {
      await root.fiber.dispose();
    }
  });

  it('exports a separate DSH target with DSH peers without adding its kernel to KeeCo', () => {
    const inbound = buildHostPluginTarget({
      files: files(),
      target: 'keeco',
      name: '@example/keeco-tool',
      version: '1.0.0'
    });
    const outbound = buildHostPluginTarget({
      files: inbound.files,
      target: 'dsh',
      name: '@example/dsh-export',
      version: '1.0.1'
    });
    expect(outbound.findings).toEqual([]);
    const manifest = JSON.parse(
      Buffer.from(outbound.files.find((file) => file.path === 'package.json')!.content).toString()
    );
    expect(manifest.dsh.bundle.patch).toEqual(['cordis.patch.yml']);
    expect(manifest.keeco).toBeUndefined();
    expect(manifest.peerDependencies['@deepseek-ai/dsh-tools']).toBe('0.2.2-rc.3');
    expect(
      Buffer.from(outbound.files.find((file) => file.path === 'index.js')!.content).toString()
    ).toContain('@deepseek-ai/dsh-tools');
  });

  it.each([
    ["export const inject=['accountVault']; export function apply() {}", 'host-service-needs-port'],
    ["import { privateApi } from '@deepseek-ai/dsh-tools';", 'host-api-unsupported'],
    ["import something from '@deepseek-ai/dsh-private-service';", 'host-service-needs-port'],
    [
      'export const apply = ctx => ctx.tools.register({}, { when: () => true });',
      'tool-registration-options'
    ],
    ['export const apply = () => import(process.env.PLUGIN);', 'dynamic-host-resolution']
  ])('reports untested contracts without producing an installable target', (script, reason) => {
    const result = buildHostPluginTarget({
      files: files(script),
      target: 'keeco',
      name: '@example/target',
      version: '1.0.0'
    });
    expect(result.findings.map((finding) => finding.code)).toContain(reason);
    expect(result.files).toEqual([]);
    expect(result.targetDigest).toBeNull();
  });
});
