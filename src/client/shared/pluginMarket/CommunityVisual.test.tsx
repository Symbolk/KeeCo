import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CommunityProductDetail, CommunityProductList } from './CommunityVisual';
import { catalogItemToDisplay } from './display';
import type { PluginCatalogItem } from '../api/pluginMarket';
import { i18n } from '../i18n';

afterEach(cleanup);

const digest = `sha256:${'ab'.repeat(32)}`;

const item: PluginCatalogItem = {
  display: {
    name: 'DSH 持久记忆',
    summary: '租户隔离的持久记忆',
    providerName: 'haitang1',
    icon: '',
    abilities: ['memory'],
    labels: {
      'plugin.key': 'community.dsh-memory',
      'plugin.release': '1.0.0',
      'plugin.release_digest': digest,
      'manifest.origin': 'third-party'
    }
  },
  latestKnown: {
    offerId: 'plugin.community.dsh-memory.harness.tool.v1.memory',
    revisionId: 'rev-1',
    digest
  },
  source: 'plugin',
  contract: 'harness.tool.v1',
  assemblyClass: 'execution_extension',
  availability: {
    offer: {
      offerId: 'plugin.community.dsh-memory.harness.tool.v1.memory',
      revisionId: 'rev-1',
      digest
    },
    status: 'available',
    sourceRevisionId: 'src-1',
    sourceRevisionDigest: digest,
    observedAt: '2026-09-16T00:00:00Z',
    reasonCode: 'ready',
    observationDigest: digest
  },
  createdAt: '2026-09-16T00:00:00Z'
};

describe('Community visual baselines', () => {
  it('updates names, summaries and tags together in lists and details while preserving source identity', async () => {
    const document = catalogItemToDisplay(item);
    document.product.i18n = {
      defaultLocale: 'zh-CN',
      translations: {
        'zh-CN': { name: '资料检索', summary: '检索获准访问的资料。', 'sceneTags.0': '检索' },
        en: {
          name: 'Resource search',
          summary: 'Search authorized material.',
          'sceneTags.0': 'Search'
        }
      }
    };
    document.product.sceneTags = ['检索'];
    const original = structuredClone(document);
    const { container } = render(
      <>
        <CommunityProductList documents={[document]} />
        <CommunityProductDetail document={document} />
      </>
    );
    try {
      await act(() => i18n.changeLanguage('en-US'));
      expect(container.querySelector('.catalog-item__title')?.textContent).toBe('Resource search');
      expect(container.querySelector('.market-skill-hero-title')?.textContent).toContain(
        'Resource search'
      );
      expect(container.querySelector('.catalog-item__description')?.textContent).toBe(
        'Search authorized material.'
      );
      expect(container.querySelector('.market-skill-hero-description')?.textContent).toBe(
        'Search authorized material.'
      );
      expect(container.querySelector('.catalog-item__tag')?.textContent).toBe('Search');
      expect(container.querySelector('.market-skill-scenario-tags li')?.textContent).toBe('Search');
      expect(
        [...container.querySelectorAll('.asset-identifier')].map((el) => el.textContent)
      ).toEqual([original.product.packageKey, original.product.packageKey]);
      expect(document).toEqual(original);
    } finally {
      await act(() => i18n.changeLanguage('zh-CN'));
    }
  });

  it('renders the desktop catalog and detail surfaces', () => {
    const document = catalogItemToDisplay(item);
    const { container } = render(
      <div className="lk-plugin" data-viewport="desktop">
        <CommunityProductList documents={[document]} viewport="desktop" />
        <CommunityProductDetail document={document} viewport="desktop" />
      </div>
    );
    expect(container.querySelector('.lk-list')?.getAttribute('data-viewport')).toBe('desktop');
    expect(container.querySelector('.plugin-product-detail')?.getAttribute('data-viewport')).toBe(
      'desktop'
    );
    expect(container.querySelector('.market-skill-detail')).toBeTruthy();
    expect(screen.getAllByText('DSH 持久记忆').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: '信息' }));
    expect(screen.getByLabelText('资源信息')).toBeTruthy();
    expect(screen.getAllByText('已安装').length).toBeGreaterThan(0);
    expect(screen.getByText('可用')).toBeTruthy();
  });

  it('renders the narrow catalog and stacked detail surfaces', () => {
    const document = catalogItemToDisplay(item);
    const { container } = render(
      <div className="lk-plugin" data-viewport="narrow">
        <CommunityProductList documents={[document]} viewport="narrow" />
        <CommunityProductDetail document={document} viewport="narrow" />
      </div>
    );
    expect(container.querySelector('.lk-list')?.getAttribute('data-viewport')).toBe('narrow');
    expect(container.querySelector('.plugin-product-detail')?.getAttribute('data-viewport')).toBe(
      'narrow'
    );
    expect(container.querySelector('.catalog-item')).toBeTruthy();
    expect(container.querySelector('.lk-card-button')).toBeNull();
  });
});
