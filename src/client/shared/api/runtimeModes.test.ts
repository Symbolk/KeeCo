import { describe, expect, it } from 'vitest';
import { parseRuntimeModeCatalog, selectedRuntimeMode } from './runtimeModes';

const entry = {
  id: 'unknown-plugin',
  revision: 'old',
  name: '新模式',
  summary: '由插件提供',
  mechanism: { name: 'Mechanism', idea: '核心思想' },
  packageKey: 'new-package',
  packageName: '新插件',
  providerVersion: '1',
  group: 'new-group',
  available: true,
  reason: '',
  reasonCode: ''
};
describe('runtime mode catalog', () => {
  it('accepts new IDs without silently upgrading an explicit stale revision', () => {
    const catalog = parseRuntimeModeCatalog({
      revision: 'catalog',
      defaultId: entry.id,
      items: [{ ...entry, revision: 'new' }]
    });
    expect(selectedRuntimeMode(catalog, undefined)?.revision).toBe('new');
    expect(selectedRuntimeMode(catalog, { id: entry.id })?.revision).toBe('new');
    expect(selectedRuntimeMode(catalog, { id: entry.id, revision: 'old' })).toBeUndefined();
    expect(selectedRuntimeMode(catalog, { id: 'removed-plugin' })).toBeUndefined();
  });
  it('rejects duplicate IDs and unavailable defaults', () => {
    expect(() =>
      parseRuntimeModeCatalog({ revision: 'c', defaultId: entry.id, items: [entry, entry] })
    ).toThrow();
    expect(() =>
      parseRuntimeModeCatalog({
        revision: 'c',
        defaultId: entry.id,
        items: [{ ...entry, available: false, reason: '需要配置' }]
      })
    ).toThrow();
  });
  it('keeps an exact plugin selection ahead of message shortcuts', () => {
    const shortcut = { ...entry, id: 'shortcut-plugin', legacyKey: 'parallel' };
    const catalog = parseRuntimeModeCatalog({
      revision: 'catalog',
      defaultId: entry.id,
      items: [entry, shortcut]
    });
    expect(selectedRuntimeMode(catalog, undefined, 'parallel')).toEqual(shortcut);
    expect(selectedRuntimeMode(catalog, entry, 'parallel')).toEqual(entry);
    expect(
      selectedRuntimeMode(catalog, { ...entry, revision: 'stale' }, 'parallel')
    ).toBeUndefined();
    expect(selectedRuntimeMode(catalog, undefined, 'missing')).toBeUndefined();
  });
});
