import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PLUGIN_SCHEMA,
  MCP_SCHEMA,
  readAgentPluginDirectory,
  exportAgentPluginPackage,
  parseAgentPluginPackage
} from '@keeco/imports';
const temporary: string[] = [];
const text = '---\nname: good\ndescription: Good fixture\n---\nDo nothing.';
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agent-plugin-test-'));
  temporary.push(root);
  await writeFile(
    join(root, 'plugin.json'),
    JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'fixture' })
  );
  return root;
}
async function skill(root: string) {
  await mkdir(join(root, 'skills/good'), { recursive: true });
  await writeFile(join(root, 'skills/good/SKILL.md'), text);
}
afterEach(async () => {
  for (const path of temporary.splice(0)) await rm(path, { recursive: true });
});
describe('Agent Plugins bounded directory reader', () => {
  it('reads real contained files and roundtrips arbitrary binary assets', async () => {
    const root = await setup();
    await skill(root);
    await writeFile(join(root, 'skills/good/blob.bin'), new Uint8Array([255, 0, 23]));
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.provenance).toBe('directory-read');
    expect(result.pkg.containment).toBe('verified-at-read');
    const exported = exportAgentPluginPackage(result.pkg);
    const parsed = parseAgentPluginPackage({ market: 'agent-plugins', ...exported });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pkg.skills).toEqual(result.pkg.skills);
      expect(parsed.pkg.containment).toBe('unverified');
    }
    expect(exported.files.find((f) => f.path.endsWith('blob.bin'))?.content).toEqual(
      new Uint8Array([255, 0, 23])
    );
  });
  it('allows an in-root symlink to a skill regular file', async () => {
    const root = await setup();
    await mkdir(join(root, 'skills/good'), { recursive: true });
    await writeFile(join(root, 'instruction.md'), text);
    await symlink('../../instruction.md', join(root, 'skills/good/SKILL.md'));
    const result = await readAgentPluginDirectory(root);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.pkg.skills).toHaveLength(1);
  });
  it('rejects a root manifest symlink escaping the root before components', async () => {
    const root = await setup();
    const outside = await setup();
    await rm(join(root, 'plugin.json'));
    await symlink(join(outside, 'plugin.json'), join(root, 'plugin.json'));
    const result = await readAgentPluginDirectory(root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics[0]?.code).toBe('path_escape');
  });
  it('rejects escaping skills location but retains valid MCP', async () => {
    const root = await setup();
    const outside = await setup();
    await skill(outside);
    await symlink(join(outside, 'skills'), join(root, 'skills'));
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        $schema: MCP_SCHEMA,
        mcpServers: { fixture: { type: 'stdio', command: 'fixture' } }
      })
    );
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.skills).toHaveLength(0);
    expect(result.pkg.servers).toHaveLength(1);
    expect(result.pkg.diagnostics.some((d) => d.code === 'path_escape')).toBe(true);
  });
  it('skips an escaping SKILL.md without skipping siblings', async () => {
    const root = await setup();
    await skill(root);
    const outside = await setup();
    await writeFile(join(outside, 'outside.md'), 'OUTSIDE BYTE MARKER');
    await mkdir(join(root, 'skills/bad'));
    await symlink(join(outside, 'outside.md'), join(root, 'skills/bad/SKILL.md'));
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.skills.map((s) => s.name)).toEqual(['good']);
    expect(result.pkg.files.some((f) => f.path.includes('bad'))).toBe(false);
  });
  it('skips MCP escaping command/cwd without interpreting opaque args as paths', async () => {
    const root = await setup();
    const outside = await setup();
    await symlink(outside, join(root, 'escape'));
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        $schema: MCP_SCHEMA,
        mcpServers: {
          good: { type: 'stdio', command: 'fixture', args: [join(outside, 'do-not-read')] },
          bad: { type: 'stdio', command: './escape/run' },
          cwd: { type: 'stdio', command: 'fixture', cwd: './escape' }
        }
      })
    );
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.servers.map((s) => s.name)).toEqual(['good']);
  });
  it('wrong filesystem kinds disable only their component type', async () => {
    const root = await setup();
    await skill(root);
    await mkdir(join(root, 'mcp.json'));
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.skills).toHaveLength(1);
    expect(result.pkg.diagnostics.some((d) => d.code === 'invalid_mcp_location')).toBe(true);
    const other = await setup();
    await writeFile(join(other, 'skills'), 'not-directory');
    const parsed = await readAgentPluginDirectory(other);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.pkg.diagnostics.some((d) => d.code === 'invalid_skills_location')).toBe(true);
  });
  it('does not block reading a FIFO', async () => {
    const root = await setup();
    await skill(root);
    await promisify(execFile)('/usr/bin/mkfifo', [join(root, 'mcp.json')]);
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.skills).toHaveLength(1);
    expect(result.pkg.diagnostics.some((d) => d.code === 'not_regular_file')).toBe(true);
  });
  it('bounds counts, individual bytes, total bytes and recursion', async () => {
    const root = await setup();
    await skill(root);
    await writeFile(join(root, 'big'), Buffer.alloc(512));
    for (const limits of [
      { maxFiles: 1 },
      { maxFileBytes: 200 },
      { maxTotalBytes: 200 },
      { maxDepth: 1 }
    ])
      expect((await readAgentPluginDirectory(root, limits)).ok).toBe(false);
  });
  it('denies a directory symlink cycle and still loads valid skills', async () => {
    const root = await setup();
    await skill(root);
    await symlink('.', join(root, 'cycle'));
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.skills).toHaveLength(1);
    expect(result.pkg.diagnostics.some((d) => d.code === 'directory_cycle')).toBe(true);
  });
});

describe('MCP declaration resolution before normalization', () => {
  it('rejects a symlink plus parent traversal even when its lexical target exists inside', async () => {
    const root = await setup();
    const outside = await setup();
    await mkdir(join(outside, 'nested'));
    await writeFile(join(outside, 'run'), 'outside');
    await writeFile(join(root, 'run'), 'inside lexical decoy');
    await symlink(join(outside, 'nested'), join(root, 'alias'));
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        $schema: MCP_SCHEMA,
        mcpServers: { bad: { type: 'stdio', command: './alias/../run' } }
      })
    );
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.servers).toHaveLength(0);
    expect(result.pkg.diagnostics.some((item) => item.code === 'mcp_path_denied')).toBe(true);
  });
  it('exports contained symlink-dependent commands to the actual copied file', async () => {
    const root = await setup();
    await mkdir(join(root, 'actual/nested'), { recursive: true });
    await writeFile(join(root, 'actual/run'), 'correct executable bytes, never executed');
    await symlink('./actual/nested', join(root, 'alias'));
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        $schema: MCP_SCHEMA,
        mcpServers: { good: { type: 'stdio', command: './alias/../run' } }
      })
    );
    const result = await readAgentPluginDirectory(root);
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.servers).toHaveLength(1);
    const output = exportAgentPluginPackage(result.pkg);
    const reparsed = parseAgentPluginPackage({ market: 'agent-plugins', ...output });
    if (!reparsed.ok) throw new Error(reparsed.error);
    expect(reparsed.pkg.servers[0]?.config).toMatchObject({ command: './actual/run' });
    expect(output.differences.some((item) => item.code === 'export_resolved_symlink_path')).toBe(
      true
    );
  });
});
