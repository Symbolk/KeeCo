import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { apiProfile, platformProfile, openComposition, monitorRegistration } from '@keeco/plugins';
import { monitorConfigSchema } from '@keeco/monitor';
import { platformPluginSettings } from '@keeco/config';
import { bundledPluginDocumentation } from '../apps/api/src/bundled-plugin-documentation.js';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import { cordisSessionItems, withSessionExecutions } from '../apps/api/src/cordis-plugin-views.js';

describe('plugin documentation and configuration contract', () => {
  it('documents every field offered by the platform online forms', () => {
    for (const [key, definition] of Object.entries(platformPluginSettings)) {
      const guide = bundledPluginDocumentation(key).find(
        (file) => file.path === 'configuration.md'
      )!.content;
      for (const field of Object.keys(definition.fields))
        expect(guide, `${key}.${field}`).toContain(field);
    }
  });
  it('covers every platform/API plugin and keeps public documentation links inside the declared inventory', () => {
    const documents = bundledPluginCatalog(
      [...platformProfile, ...apiProfile].map((row) => ({ ...row, active: true }))
    );
    for (const document of documents) {
      const key = document.product.packageKey;
      const files = bundledPluginDocumentation(key);
      expect(files.length, key).toBeGreaterThanOrEqual(2);
      expect(document.product.documentation, key).toBe(files[0]?.content);
      // Public guides need a title and body; wording and length can vary by plugin.
      expect(files[0]?.content.trim(), key).toMatch(/^# [^\n]+\n[\s\S]*\S$/u);
      expect(files.find((file) => file.path === 'configuration.md')?.content.trim(), key).toMatch(
        /^# [^\n]+\n[\s\S]*\S$/u
      );
      for (const file of files.filter((file) =>
        ['README.md', 'configuration.md'].includes(file.path)
      )) {
        for (const [, link] of file.content.matchAll(/\]\(([^)]+)\)/g)) {
          if (link!.startsWith('https:')) continue;
          expect(
            files.some((candidate) => candidate.path === link),
            `${key}: ${link}`
          ).toBe(true);
        }
      }
    }
  });

  it('covers live Harness core entries and first-party installed plugins without opening arbitrary paths', () => {
    for (const name of [
      'llm',
      'systemPrompt',
      'tools',
      'sessions',
      'sessionProjections',
      'agents',
      'agentLoop',
      'sessionPersistence',
      'loader',
      'host-adapter:0'
    ]) {
      expect(
        bundledPluginDocumentation(`harness.core.${name}`).filter((file) => file.language === 'zh'),
        name
      ).toHaveLength(2);
    }
    expect(bundledPluginDocumentation('text-tools')[0]?.content).toContain('NFKC');
    for (const key of [
      '../config/local.yaml',
      'harness.core.host-adapter:0/../../secret',
      '__proto__'
    ])
      expect(bundledPluginDocumentation(key)).toEqual([]);
  });

  it('projects the mounted plugin schema and documentation while form help does not change execution binding', async () => {
    const context = new Context();
    const composition = openComposition(context, [{ id: 'keeco-monitor', name: '@keeco/monitor' }]);
    try {
      await composition.mount(monitorRegistration(300));
      const documents = withSessionExecutions(bundledPluginCatalog(composition.snapshot()), []);
      const item = cordisSessionItems(documents)[0]!;
      expect(item.composition?.configSchema).toMatchObject({
        properties: {
          capacity: { title: '事件保留数量', minimum: 1, maximum: 10000, default: 300 }
        }
      });
      expect(item.cordisDocument.product.documentation).toContain('诊断事件');
      expect(item.cordisDocument.product.delivery).toBe('builtin-static');
      const changed = documents.map((document) => ({
        ...document,
        sessionModule: {
          ...document.sessionModule!,
          configSchema: { description: 'Revised form help' }
        }
      }));
      expect(withSessionExecutions(changed, [])[0]?.sessionExecution?.version).toBe(
        documents[0]?.sessionExecution?.version
      );
      expect(monitorConfigSchema.parse({})).toEqual({ capacity: 300 });
      for (const capacity of [0, 1.5, 10001])
        expect(monitorConfigSchema.safeParse({ capacity }).success).toBe(false);
    } finally {
      await composition.dispose();
    }
  });
});
