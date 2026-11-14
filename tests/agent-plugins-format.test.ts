import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  PLUGIN_SCHEMA,
  MCP_SCHEMA,
  parseAgentPluginPackage,
  parseAgentPluginMcp,
  parseEcosystemBundle,
  inspectEcosystemBundle,
  toPluginPackageRegistration,
  exportAgentPluginPackage,
  InMemoryImportStore
} from '@keeco/imports';
import type { AgentPluginBundle } from '@keeco/imports';
const bytes = (value: unknown) =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
function bundle(
  manifest: unknown = { $schema: PLUGIN_SCHEMA, name: 'fixture' },
  files: AgentPluginBundle['files'] = []
): AgentPluginBundle {
  return {
    market: 'agent-plugins',
    files: [{ path: 'plugin.json', content: bytes(manifest) }, ...files]
  };
}
const goodSkill = {
  path: 'skills/valid/SKILL.md',
  content: bytes('---\nname: valid\ndescription: Valid fixture\n---\nBody')
};
const read = (path: string) =>
  JSON.parse(readFileSync(resolve('tests/fixtures/protocols', path), 'utf8')) as unknown;
const ajv = new Ajv2020({ strict: false });
const manifestSchema = read('official/agent-plugins/plugin.schema-1.0.0.json');
const mcpSchema = read('official/agent-plugins/mcp.schema-1.0.0.json');
const validateManifest = ajv.compile(manifestSchema as object);
const validateMcp = ajv.compile(mcpSchema as object);

describe('Agent Plugins 1.0.0 format and admission separation', () => {
  it.each(['manifest-valid-minimal.json', 'manifest-valid-full.json'])(
    'loads official archive sample %s',
    (name) => {
      const manifest = read(`samples/agent-plugins/${name}`);
      expect(validateManifest(manifest)).toBe(true);
      const parsed = parseEcosystemBundle(bundle(manifest));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.pkg.executable).toBe(false);
        expect(parsed.pkg.admission.installable).toBe(false);
      }
    }
  );
  it.each(['manifest-missing-name.json', 'manifest-bad-name.json'])(
    'rejects malformed official sample %s before components',
    (name) => {
      const value = read(`samples/agent-plugins/${name}`);
      expect(validateManifest(value)).toBe(false);
      expect(parseAgentPluginPackage(bundle(value, [goodSkill])).ok).toBe(false);
    }
  );
  it('reports and ignores unknown fields although the official schema rejects them', () => {
    const manifest = {
      $schema: PLUGIN_SCHEMA,
      name: 'fixture',
      skills: './override',
      mcpServers: { unsafe: { command: 'execute' } }
    };
    expect(validateManifest(manifest)).toBe(false);
    const result = parseAgentPluginPackage(bundle(manifest, [goodSkill]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pkg.schemaConformant).toBe(false);
    expect(result.pkg.skills).toHaveLength(1);
    expect(result.pkg.servers).toHaveLength(0);
    expect(result.pkg.manifest).not.toHaveProperty('skills');
    expect(result.pkg.originalManifest).toEqual(manifest);
  });
  it('ignores unsupported extension value semantics and non-object extensions', () => {
    for (const extensions of [
      42,
      { 'com.example.client': false },
      { 'com.example.client': { trust: 'trusted', execute: true } }
    ]) {
      const parsed = parseAgentPluginPackage(
        bundle({ $schema: PLUGIN_SCHEMA, name: 'fixture', extensions }, [goodSkill])
      );
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.pkg.skills).toHaveLength(1);
        expect(parsed.pkg.trust).toBe('untrusted');
      }
    }
  });
  it.each([undefined, '', 'release-autumn', '2.3.4'])(
    'preserves original version %s separately from ledger identity',
    async (version) => {
      const manifest = {
        $schema: PLUGIN_SCHEMA,
        name: 'fixture',
        ...(version === undefined ? {} : { version })
      };
      const inspected = inspectEcosystemBundle(bundle(manifest));
      expect('error' in inspected).toBe(false);
      if ('error' in inspected) return;
      expect(inspected.pkg.originalVersion).toBe(version ?? null);
      expect(inspected.manifest.source).toBe('agent-plugins');
      expect(inspected.manifest.version).toMatch(/^0\.0\.0\+sha256\./);
      expect(inspected.report.standard?.['originalVersion']).toBe(version ?? null);
      const handoff = toPluginPackageRegistration(inspected.pkg, 'tenant');
      expect(handoff.registration).toBeNull();
      expect(handoff.trust).toBe('untrusted');
      expect(handoff.package.originalVersion).toBe(version ?? null);
      expect(handoff.package.admission.reasons.includes('platform_requires_semver')).toBe(false);
      const store = new InMemoryImportStore();
      const row = await store.save({
        manifest: inspected.manifest,
        digest: inspected.pkg.sourceDigest,
        report: inspected.report,
        now: new Date()
      });
      expect((await store.get({ id: row.id }))?.report.standard?.['originalVersion']).toBe(
        version ?? null
      );
    }
  );
  it('only discovers immediate skill children and keeps good siblings', () => {
    const result = parseAgentPluginPackage(
      bundle(undefined, [
        goodSkill,
        { path: 'skills/bad/SKILL.md', content: bytes('not yaml') },
        { path: 'skills/deep/nested/SKILL.md', content: goodSkill.content }
      ])
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pkg.skills.map((s) => s.name)).toEqual(['valid']);
    expect(result.pkg.diagnostics.some((d) => d.code === 'invalid_skill')).toBe(true);
  });
  it('bad MCP root only disables MCP, whereas bad individual entries only skip themselves', () => {
    for (const mcp of [
      { nope: true },
      {
        $schema: MCP_SCHEMA,
        mcpServers: {
          good: { type: 'stdio', command: 'fixture' },
          bad: { type: 'stdio', command: '../escape' }
        }
      }
    ]) {
      const parsed = parseAgentPluginPackage(
        bundle(undefined, [goodSkill, { path: 'mcp.json', content: bytes(mcp) }])
      );
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.pkg.skills).toHaveLength(1);
      expect(parsed.pkg.servers).toHaveLength('nope' in mcp ? 0 : 1);
    }
  });
  it('missing components are not errors', () => {
    const parsed = parseAgentPluginPackage(bundle());
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.pkg.diagnostics.filter((d) => d.layer === 'component')).toEqual([]);
  });
  it('rejects duplicate/raw traversal names and bounded bytes', () => {
    expect(
      parseAgentPluginPackage(bundle(undefined, [{ path: 'plugin.json', content: bytes('{}') }])).ok
    ).toBe(false);
    expect(
      parseAgentPluginPackage(bundle(undefined, [{ path: '../secret', content: bytes('') }])).ok
    ).toBe(false);
    expect(parseAgentPluginPackage(bundle(), { maxFileBytes: 1 }).ok).toBe(false);
    expect(parseAgentPluginPackage(bundle(undefined, [goodSkill]), { maxTotalBytes: 100 }).ok).toBe(
      false
    );
    expect(parseAgentPluginPackage(bundle(undefined, [goodSkill]), { maxFiles: 1 }).ok).toBe(false);
  });
  it('export/reparse is deterministic and preserves asset bytes and original version', () => {
    const manifest = {
      $schema: PLUGIN_SCHEMA,
      name: 'fixture',
      version: 'autumn',
      extra: 'ignored',
      extensions: { 'com.example.client': { custom: true } }
    };
    const parsed = parseAgentPluginPackage(
      bundle(manifest, [
        goodSkill,
        { path: 'skills/valid/assets/blob.bin', content: new Uint8Array([0, 255, 32]) },
        {
          path: 'mcp.json',
          content: bytes({
            $schema: MCP_SCHEMA,
            mcpServers: {
              a: { type: 'stdio', command: 'fixture', args: ['../../opaque', '${PLUGIN_DATA}/a'] }
            }
          })
        }
      ])
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const exported = exportAgentPluginPackage(parsed.pkg);
    expect(exported).toEqual(exportAgentPluginPackage(parsed.pkg));
    const again = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: exported.files,
      directories: exported.directories
    });
    if (!again.ok) throw new Error(again.error);
    expect(again.pkg.skills).toEqual(parsed.pkg.skills);
    expect(again.pkg.servers).toEqual(parsed.pkg.servers);
    expect(again.pkg.originalVersion).toBe('autumn');
    expect(validateManifest(again.pkg.originalManifest)).toBe(true);
    expect(
      validateMcp(
        JSON.parse(
          new TextDecoder().decode(exported.files.find((f) => f.path === 'mcp.json')!.content)
        )
      )
    ).toBe(true);
    expect(exported.files.find((f) => f.path.endsWith('blob.bin'))?.content).toEqual(
      new Uint8Array([0, 255, 32])
    );
    expect(exported.differences.some((d) => d.code === 'export_canonicalized')).toBe(true);
  });
});
describe('portable MCP static configuration', () => {
  it('validates pinned schema sample and all three transports without expansion', () => {
    const raw = read('samples/agent-plugins/mcp-valid.json');
    expect(validateMcp(raw)).toBe(true);
    const result = parseAgentPluginMcp(bytes(raw));
    expect(result.valid).toBe(true);
    expect(result.servers.map((s) => s.config.type)).toEqual([
      'stdio',
      'streamable-http',
      'streamable-http',
      'sse'
    ]);
    expect(result.servers[0]?.config).toMatchObject({
      args: ['--data', '${PLUGIN_DATA}/validator'],
      env: { CONFIG: '${PLUGIN_ROOT}/config.json' }
    });
  });
  it.each([
    'mcp-header-dup-case.json',
    'mcp-command-escape.json',
    'mcp-cwd-invalid-form.json',
    'mcp-url-userinfo.json'
  ])('rejects semantic violation %s', (name) => {
    const result = parseAgentPluginMcp(bytes(read(`samples/agent-plugins/${name}`)));
    expect(result.valid).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });
  it.each([
    { type: 'stdio', command: 'node script.js' },
    { type: 'stdio', executableId: 'approved-process', isolationProfile: 'default' },
    { type: 'stdio', command: 'node', executableId: 'approved-process' },
    { type: 'stdio', command: '/usr/bin/node' },
    { type: 'stdio', command: 'x', cwd: '${PLUGIN_DATA}/../escape' },
    { type: 'stdio', command: 'x', env: { PLUGIN_ROOT: 'override' } },
    { type: 'streamable-http', url: 'http://example.com/mcp' },
    { type: 'sse', url: 'https://example.com/mcp#x' },
    { type: 'sse', url: 'https://example.com', headers: { X: 'bad\r\n' } }
  ])('rejects invalid server %#', (config) => {
    expect(
      parseAgentPluginMcp(bytes({ $schema: MCP_SCHEMA, mcpServers: { fixture: config } })).servers
    ).toEqual([]);
  });
  it('keeps opaque args, env, headers and unknown placeholders literal', () => {
    const config = {
      type: 'stdio',
      command: 'fixture',
      args: ['../../outside', '${HOME}', '${PLUGIN_ROOT}/a'],
      env: { A: '${SECRET}' },
      cwd: '${PLUGIN_DATA}/cache'
    };
    expect(
      parseAgentPluginMcp(bytes({ $schema: MCP_SCHEMA, mcpServers: { fixture: config } }))
        .servers[0]?.config
    ).toEqual(config);
  });
});

describe('portable export component boundaries', () => {
  it('omits invalid fixed locations instead of exporting another broken package', () => {
    const parsed = parseAgentPluginPackage(
      bundle(undefined, [
        { path: 'skills', content: bytes('wrong kind') },
        { path: 'mcp.json/invalid.txt', content: bytes('wrong kind') }
      ])
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const exported = exportAgentPluginPackage(parsed.pkg);
    expect(exported.files.map((file) => file.path)).toEqual(['plugin.json']);
    const result = parseAgentPluginPackage({ market: 'agent-plugins', ...exported });
    if (!result.ok) throw new Error(result.error);
    expect(result.pkg.diagnostics.filter((item) => item.layer === 'component')).toEqual([]);
    expect(
      exported.differences.some((item) => item.code === 'export_omitted_invalid_location')
    ).toBe(true);
  });
});
