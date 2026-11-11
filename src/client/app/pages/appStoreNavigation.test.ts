import type { AppStoreInstallation } from '@keeco/contracts';
import { describe, expect, it } from 'vitest';
import {
  installationStatus,
  matchesInstallationFilter,
  storeCategories,
  storeCategory,
  storeHref
} from './appStoreNavigation';
import { isMarketFocusedSurfacePath } from '../../shared/menu/marketRoutes';

describe('unified app-store navigation', () => {
  it('defaults to built-in apps and keeps only the three application categories', () => {
    expect(storeCategory('/market', new URLSearchParams())).toBe('builtin-app');
    expect(storeCategories).toHaveLength(3);
    for (const category of storeCategories) {
      expect(storeCategory(`/market/${category.path}`, new URLSearchParams())).toBe(category.key);
      expect(storeCategory(`/market/${category.key}`, new URLSearchParams())).toBe(category.key);
      expect(isMarketFocusedSurfacePath(`/market/${category.path}`)).toBe(false);
    }
  });
  it('keeps historical system-app links on built-in domains while OS links stay separate', () => {
    for (const path of ['/market/system-apps', '/market/system-app']) {
      expect(storeCategory(path, new URLSearchParams('search=日程'))).toBe('builtin-app');
    }
    expect(storeCategory('/market', new URLSearchParams('category=system-app'))).toBe(
      'builtin-app'
    );
    expect(storeCategory('/market/os-apps', new URLSearchParams())).toBe('os-app');
    expect(storeCategory('/market', new URLSearchParams('category=os-app'))).toBe('os-app');
  });
  it('keeps existing nested details under their category without treating similarly prefixed routes as categories', () => {
    for (const [path, category] of [
      ['/market/agents/detail', 'all'],
      ['/market/models/detail', 'all'],
      ['/market/workflows/detail', 'all']
    ]) {
      expect(storeCategory(path!, new URLSearchParams())).toBe(category);
    }
    expect(storeCategory('/market/models-extra/detail', new URLSearchParams())).toBe('builtin-app');
    expect(storeCategory('/market/models/detail', new URLSearchParams('category=os-app'))).toBe(
      'os-app'
    );
  });
  it('preserves list conditions through detail, close, and reload', () => {
    const source = new URLSearchParams({
      category: 'external-app',
      view: 'installed',
      search: '日程',
      status: 'installed',
      publisher: 'KeeCo'
    });
    const detail = storeHref(source, { item: 'server-id' });
    const loaded = new URL(detail, 'http://keeco.local');
    expect(storeCategory(loaded.pathname, loaded.searchParams)).toBe('external-app');
    source.delete('publisher');
    expect(storeHref(loaded.searchParams, { item: null })).toBe(`/market?${source}`);
  });
  it('never presents a pending or fenced installation as ready', () => {
    expect(installationStatus({ realizationState: 'pending' } as AppStoreInstallation)).toBe(
      '安装中'
    );
    expect(
      installationStatus({
        realizationState: 'ready',
        admissionOpen: false
      } as AppStoreInstallation)
    ).toBe('已安装 · 访问已关闭');
    expect(installationStatus({ realizationState: 'failed' } as AppStoreInstallation)).toBe(
      '安装失败'
    );
  });
});

it('filters completed installations separately from pending, failed and removed records', () => {
  const pending = { realizationState: 'pending' } as AppStoreInstallation;
  const failed = { realizationState: 'failed' } as AppStoreInstallation;
  const ready = { realizationState: 'ready', admissionOpen: false } as AppStoreInstallation;
  const removed = { realizationState: 'uninstalled' } as AppStoreInstallation;
  expect(matchesInstallationFilter([pending, failed], 'installed')).toBe(false);
  expect(matchesInstallationFilter([pending, ready], 'installed')).toBe(true);
  expect(matchesInstallationFilter([ready], 'uninstalled')).toBe(false);
  expect(matchesInstallationFilter([removed], 'uninstalled')).toBe(true);
  expect(matchesInstallationFilter([pending, failed], 'failed')).toBe(true);
});

it('maps historical technical category links to all without hiding other apps', () => {
  for (const [kind, path] of [
    ['agent', 'agents'],
    ['skill', 'skills'],
    ['workflow', 'workflows'],
    ['model', 'models'],
    ['plugin', 'plugins']
  ]) {
    expect(storeCategory(`/market/${path}`, new URLSearchParams())).toBe('all');
    expect(storeCategory('/market', new URLSearchParams({ category: kind! }))).toBe('all');
  }
});
