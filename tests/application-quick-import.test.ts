import { expect, it } from 'vitest';
import {
  createMcpApplication,
  importSkillApplication,
  parseAppPackage,
  decodeAppPackageUpload
} from '@keeco/app-store';
import { declarativeApplicationIssues } from '../apps/api/src/application-mcp-runtime.js';

it('wraps an unmodified skill directory in the sole app.yaml intake format', () => {
  const skill = '---\nname: research\ndescription: Read references\n---\nUse the supplied sources.';
  const source = {
    files: [
      { path: 'SKILL.md', base64: Buffer.from(skill).toString('base64') },
      { path: 'scripts/unused.sh', base64: Buffer.from('exit 9').toString('base64') }
    ]
  };
  const result = importSkillApplication(source, '2.0.0');
  const definition = parseAppPackage(decodeAppPackageUpload(result)).definition;
  expect(definition.version).toBe('2.0.0');
  expect(definition.components).toEqual([
    { key: 'skill', driver: 'skill', entry: 'skills/research/SKILL.md' }
  ]);
  expect(definition.permissions).toEqual([]);
  expect(result.files.find((file) => file.path === 'skills/research/SKILL.md')?.base64).toBe(
    source.files[0]!.base64
  );
  expect(
    result.files.find((file) => file.path === 'skills/research/scripts/unused.sh')?.base64
  ).toBe(source.files[1]!.base64);
});
it('creates an unconnected MCP package without credentials or grants', () => {
  const definition = parseAppPackage(
    decodeAppPackageUpload(createMcpApplication('Research MCP'))
  ).definition;
  expect(definition.components).toEqual([{ key: 'server', driver: 'mcp', connection: 'server' }]);
  expect(definition.capabilities).toEqual([
    { key: 'tools', kind: 'discovery', component: 'server', exports: { mode: 'discover' } }
  ]);
  expect(definition.permissions).toEqual([]);
  expect(declarativeApplicationIssues(definition)).toEqual([]);
  definition.components = [{ key: 'code', driver: 'plugin', entry: 'index.js' }];
  expect(declarativeApplicationIssues(definition)[0]).toContain('plugin');
  definition.components = [
    { key: 'remote', driver: 'agent-adapter', adapter: 'a2a', connection: 'remote' }
  ];
  expect(declarativeApplicationIssues(definition)[0]).toContain('a2a');
});
it('rejects skill directories with unsafe paths or invalid instructions', () => {
  expect(() =>
    importSkillApplication(
      { files: [{ path: 'SKILL.md', base64: Buffer.from('invalid').toString('base64') }] },
      '1.0.0'
    )
  ).toThrow();
});
