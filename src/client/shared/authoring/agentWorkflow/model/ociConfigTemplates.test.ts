import { describe, expect, it } from 'vitest';
import { OCI_VALUE_KEYS, placeholderFor } from './ociConfigInjection';
import { OCI_DIRECT_EDIT_TEMPLATES, pathForOciDirectEditTemplate } from './ociConfigTemplates';

describe('OCI direct-edit templates', () => {
  it('covers env, yaml, k8s and json starters with model placeholders', () => {
    expect(OCI_DIRECT_EDIT_TEMPLATES.map((template) => template.id)).toEqual([
      'env',
      'yaml',
      'k8s',
      'json'
    ]);
    for (const template of OCI_DIRECT_EDIT_TEMPLATES) {
      expect(template.content).toContain(placeholderFor(OCI_VALUE_KEYS.modelBaseUrl));
      expect(template.content).toContain(placeholderFor(OCI_VALUE_KEYS.modelApiKey));
      expect(template.content).toContain(placeholderFor(OCI_VALUE_KEYS.modelName));
    }
  });

  it('keeps the current directory and avoids colliding with another file', () => {
    expect(pathForOciDirectEditTemplate('/home/node/config.yaml', '.env', [])).toBe(
      '/home/node/.env'
    );
    expect(
      pathForOciDirectEditTemplate('/home/node/config.yaml', '.env', ['/home/node/.env'])
    ).toBe('/home/node/.env-2');
  });
});
