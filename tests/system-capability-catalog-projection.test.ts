import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetLocale, localizedAssetField } from '@keeco/contracts';
import { SystemCapabilityCatalog } from '@keeco/execution-plane';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';

afterEach(() => vi.restoreAllMocks());

describe('bounded immutable locale normalization', () => {
  it.each(['sr_Cyrl_RS', 'EN_us', 'invalid_locale_!'])(
    'normalizes a repeated locale once without changing semantics: %s',
    (language) => {
      let expected: string;
      try {
        expected = Intl.getCanonicalLocales(language.replaceAll('_', '-'))[0] ?? language;
      } catch {
        expected = language;
      }
      const canonicalize = vi.spyOn(Intl, 'getCanonicalLocales');
      for (let index = 0; index < 40; index++) expect(assetLocale(language)).toBe(expected);
      expect(canonicalize).toHaveBeenCalledTimes(1);
    }
  );

  it('bounds retained language keys and re-normalizes evicted entries', () => {
    const canonicalize = vi.spyOn(Intl, 'getCanonicalLocales');
    expect(assetLocale('fr-x-first')).toBe('fr-x-first');
    expect(assetLocale('fr-x-first')).toBe('fr-x-first');
    expect(canonicalize).toHaveBeenCalledTimes(1);
    for (let index = 0; index < 128; index++) assetLocale(`fr-x-slot${index}`);
    expect(assetLocale('fr-x-first')).toBe('fr-x-first');
    expect(canonicalize).toHaveBeenCalledTimes(130);
  });
});

function definition(): ToolDefinition {
  return {
    name: 'mcp.projection.lookup',
    description: 'Private model instruction',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    display: {
      provider: 'Published provider',
      operation: 'Published operation',
      i18n: {
        defaultLocale: 'en',
        translations: {
          en: { name: 'First operation', operation: 'First operation' },
          'zh-CN': { name: '初始操作', operation: '初始操作' }
        }
      }
    },
    capabilityProvider: { id: 'original-provider', name: 'Original provider', kind: 'plugin' },
    executionPin: { capability: 'plugin.original', operation: 'lookup' },
    catalogScope: { tenantId: 'tenant-original' },
    sideEffect: 'none',
    output: { schema: { type: 'object' }, render: () => [] },
    execute: async () => ({})
  };
}

it('reads the current source on every list and immediately observes in-place metadata, schema and binding changes', () => {
  const first = definition();
  let tools = [first];
  const source = vi.fn(() => tools);
  const catalog = new SystemCapabilityCatalog(source);
  for (let index = 0; index < 20; index++) {
    const rows = catalog.list();
    expect(localizedAssetField(rows[0], 'name', 'en')).toBe('First operation');
    expect(rows[0]).toMatchObject({
      registered: true,
      capability: 'plugin.original',
      operation: 'lookup',
      tenantId: 'tenant-original',
      sideEffect: 'none'
    });
  }
  expect(source).toHaveBeenCalledTimes(20);
  first.display!.i18n!.translations.en!.name = 'Changed operation';
  first.parameters.properties = { count: { type: 'number' } };
  Object.assign(first, {
    capabilityProvider: {
      id: 'replacement-provider',
      name: 'Replacement provider',
      kind: 'plugin'
    },
    executionPin: { capability: 'plugin.replacement', operation: 'replace' },
    catalogScope: { tenantId: 'tenant-replacement' },
    sideEffect: 'external-unknown'
  });
  const updated = catalog.list()[0]!;
  expect(localizedAssetField(updated, 'name', 'en')).toBe('Changed operation');
  expect(updated).toMatchObject({
    provider: { id: 'replacement-provider' },
    capability: 'plugin.replacement',
    operation: 'replace',
    tenantId: 'tenant-replacement',
    sideEffect: 'external-unknown',
    schema: first.parameters
  });
  tools = [];
  expect(catalog.list()).toEqual([]);
  expect(source).toHaveBeenCalledTimes(22);
});

it('keeps stopped registrations unavailable and uses replacement definitions on recovery', () => {
  const original = definition();
  let live = [original];
  const catalog = new SystemCapabilityCatalog(() => live);
  const release = catalog.register([original]);
  expect(catalog.list()[0]?.registered).toBe(true);
  live = [];
  expect(catalog.list()[0]).toMatchObject({
    registered: false,
    unavailableReason: '提供这项能力的插件尚未加载或已停止。'
  });
  const replacement = definition();
  Object.assign(replacement, {
    executionPin: { capability: 'plugin.new-version', operation: 'lookup-v2' }
  });
  live = [replacement];
  expect(catalog.list()[0]).toMatchObject({
    registered: true,
    capability: 'plugin.new-version',
    operation: 'lookup-v2'
  });
  live = [];
  release();
  expect(catalog.list()).toEqual([]);
});

it('does not retain caller mutations to projected runtime presentation or schema', () => {
  const original = definition();
  const catalog = new SystemCapabilityCatalog(() => [original]);
  const first = catalog.list()[0]!;
  first.i18n!.translations.en!.name = 'Caller mutation';
  first.schema.properties = {};
  const second = catalog.list()[0]!;
  expect(localizedAssetField(second, 'name', 'en')).toBe('First operation');
  expect(second.schema).toEqual(original.parameters);
});

it('keeps ambiguous current registrations a conflict after repeated projections', () => {
  const original = definition();
  let live = [original];
  const catalog = new SystemCapabilityCatalog(() => live);
  catalog.list();
  live = [
    original,
    { ...definition(), executionPin: { capability: 'plugin.other', operation: 'lookup' } }
  ];
  expect(() => catalog.list()).toThrow('system_capability_conflict:mcp.projection.lookup');
});

it('projects only the requested live capability without touching unrelated schemas', () => {
  const selected = definition();
  const unrelated = { ...definition(), name: 'mcp.unrelated.operation' };
  Object.defineProperty(unrelated, 'parameters', {
    get() {
      throw new Error('unrelated-schema-projected');
    }
  });
  const catalog = new SystemCapabilityCatalog(() => [selected, unrelated]);
  expect(catalog.list(selected.name)).toMatchObject([{ id: selected.name, registered: true }]);
  expect(catalog.list('missing')).toEqual([]);
});

it('targeted lookup observes replacement, disposal and same-id conflicts on each call', () => {
  const original = definition();
  let live = [original];
  const catalog = new SystemCapabilityCatalog(() => live);
  const release = catalog.register([original]);
  expect(catalog.list(original.name)).toHaveLength(1);
  live = [];
  expect(catalog.list(original.name)[0]?.registered).toBe(false);
  release();
  expect(catalog.list(original.name)).toEqual([]);
  const replaced = { ...definition(), parameters: { type: 'object', required: ['changed'] } };
  live = [replaced];
  expect(catalog.list(original.name)[0]?.schema).toEqual(replaced.parameters);
  const returned = catalog.list(original.name)[0]!;
  returned.schema.required = [];
  expect(catalog.list(original.name)[0]?.schema).toEqual(replaced.parameters);
  live = [original, replaced];
  expect(() => catalog.list(original.name)).toThrow(`system_capability_conflict:${original.name}`);
  live = [{ ...original, name: 'private', executionPin: undefined } as unknown as ToolDefinition];
  expect(catalog.list('private')).toEqual([]);
});
