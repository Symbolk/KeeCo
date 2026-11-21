import { expect, it } from 'vitest';
import {
  capabilityDetailHref,
  capabilitySettingsHref,
  safeCapabilityReturn
} from './capabilityNavigation';
it('retains category and filters but removes stale selections and management tabs on return', () => {
  const result = capabilityDetailHref(
    'agents',
    { external: 'codex' },
    '/market/agents?search=docs&section=installed&app=old&tab=permissions'
  );
  const url = new URL(result, 'https://example.test');
  expect(url.pathname).toBe('/market/agents');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    search: 'docs',
    section: 'installed',
    external: 'codex'
  });
});
it('accepts only local capability return destinations', () => {
  for (const value of [
    'https://evil.test',
    '//evil.test',
    '/profile',
    '/market/../../profile',
    '/marketplace'
  ])
    expect(safeCapabilityReturn(value)).toBeUndefined();
  expect(capabilitySettingsHref('agents', { external: 'codex' }, 'https://evil.test')).toBe(
    '/settings/capabilities/agents?external=codex'
  );
});
