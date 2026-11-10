import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { apiProfile, personalLocalProfile } from '@keeco/plugins';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import { bundledPluginDocumentation } from '../apps/api/src/bundled-plugin-documentation.js';

it('offers one parent plugin with its actual shipped skill documents on both profiles', async () => {
  for (const profile of [apiProfile, personalLocalProfile]) {
    const documents = bundledPluginCatalog(profile.map((entry) => ({ ...entry, active: true })));
    const keys = documents.map((document) => document.product.packageKey);
    expect(keys).not.toContain('meeting-skills');
    expect(keys).not.toContain('coding-skills');
    for (const key of ['meeting', 'coding']) {
      expect(keys.filter((value) => value === key)).toHaveLength(1);
      const files = bundledPluginDocumentation(key);
      const skills = files.filter((file) => file.path.endsWith('/SKILL.md'));
      expect(skills).toHaveLength(4);
      for (const skill of skills) {
        expect(skill.content).toBe(
          await readFile(
            new URL(`../packages/plugins/src/builtin/${key}/${skill.path}`, import.meta.url),
            'utf8'
          )
        );
      }
      expect(
        documents.find((document) => document.product.packageKey === key)?.product.documentation
      ).toBe(files[0]!.content);
    }
  }
  expect(bundledPluginDocumentation('meeting-skills')).toEqual([]);
  expect(bundledPluginDocumentation('coding/../../config')).toEqual([]);
});
