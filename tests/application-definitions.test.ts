import { describe, expect, it } from 'vitest';
import { appDefinitionSchema } from '@keeco/contracts';
import { readFile } from 'node:fs/promises';
import { parseAppPackage, decodeAppPackageUpload, parseAppDefinitionYaml } from '@keeco/app-store';
import { builtInApplicationPackages } from '../packages/plugins/src/composition/application-packages.js';
const definitionsFromPackages = () =>
  builtInApplicationPackages().map(
    (entry) => parseAppPackage(decodeAppPackageUpload(entry)).definition
  );

describe('current application declarations', () => {
  it('defines every shipped product directly using the standard contract', () => {
    const definitions = definitionsFromPackages();
    expect(definitions.map((definition) => definition.key).sort()).toEqual(
      [
        'keeco.agenda',
        'keeco.meeting',
        'keeco.sessions',
        'keeco.todos',
        'keeco.documents',
        'keeco.files',
        'keeco.data',
        'keeco.whiteboard',
        'keeco.projects',
        'keeco.directory',
        'keeco.notifications',
        'keeco.computer',
        'keeco.photos',
        'keeco.contacts',
        'keeco.calendar',
        'keeco.sms',
        'keeco.feishu',
        'keeco.http-service',
        'lingji.appweave',
        'lingji.klein'
      ].sort()
    );
    for (const definition of definitions) {
      expect(appDefinitionSchema.parse(definition)).toEqual(definition);
      if (definition.key.startsWith('keeco.')) {
        expect(definition.components).toHaveLength(1);
        expect(definition.components[0]).toMatchObject({ driver: 'host', service: definition.key });
      } else {
        expect(definition.kind).toBe('external');
        expect(definition.components.map((component) => component.driver)).toEqual(
          definition.key === 'lingji.appweave' ? ['mcp', 'mcp', 'skill'] : ['mcp', 'skill']
        );
      }
      expect(definition.capabilities.length).toBeGreaterThan(0);
      expect(definition).not.toHaveProperty('manifest');
      expect(definition).not.toHaveProperty('predecessor');
      expect(definition).not.toHaveProperty('composition');
    }
  });

  it('keeps OS integrations separate from builtin business applications', () => {
    const definitions = definitionsFromPackages();
    expect(definitions.find((app) => app.key === 'keeco.agenda')?.kind).toBe('builtin');
    expect(definitions.find((app) => app.key === 'keeco.calendar')?.kind).toBe('os');
    const feishu = definitions.find((app) => app.key === 'keeco.feishu')!;
    expect(feishu.kind).toBe('external');
    expect(feishu.requirements.connections).toMatchObject([{ adapter: 'feishu', required: true }]);
    expect(
      feishu.capabilities.every(
        (capability) => capability.kind !== 'discovery' && capability.permissionKeys.length > 0
      )
    ).toBe(true);
  });

  it('does not share mutable declaration objects between owners or catalog initializations', () => {
    const first = definitionsFromPackages();
    first[0]!.meta.name = 'Changed';
    first[0]!.capabilities.length = 0;
    const second = definitionsFromPackages();
    expect(second[0]!.meta.name).toBe('日程');
    expect(second[0]!.capabilities.length).toBeGreaterThan(0);
  });

  it('uses app.yaml for external executors without inventing installation state', async () => {
    const definition = parseAppDefinitionYaml(
      await readFile(new URL('./fixtures/app-definitions/codex/app.yaml', import.meta.url), 'utf8')
    );
    expect(definition.kind).toBe('external');
    expect(definition.meta.tags).toEqual(['智能体']);
    expect(definition.components).toMatchObject([{ driver: 'agent-adapter', adapter: 'codex' }]);
    expect(definition).not.toHaveProperty('available');
    expect(definition).not.toHaveProperty('id');
    expect(definition).not.toHaveProperty('installationId');
    expect(definition.entrypoints.find((entry) => entry.action === 'use-in-session')).toBeDefined();
  });
});
