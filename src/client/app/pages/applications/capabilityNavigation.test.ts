import { expect, it } from 'vitest';
import {
  capabilityDetailHref,
  capabilitySettingsHref,
  safeCapabilityReturn
} from './capabilityNavigation';
it('retains category and filters but removes stale selections and management tabs on return', () => {
  const result = capabilityDetailHref(
    'mcp',
    { installation: 'trusted-id' },
    '/market/mcp?search=docs&section=installed&app=old&tab=permissions'
  );
  const url = new URL(result, 'https://example.test');
  expect(url.pathname).toBe('/market/mcp');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    search: 'docs',
    section: 'installed',
    installation: 'trusted-id'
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
  expect(capabilitySettingsHref('mcp', { installation: 'trusted-id' }, 'https://evil.test')).toBe(
    '/settings/capabilities/mcp?installation=trusted-id'
  );
});
