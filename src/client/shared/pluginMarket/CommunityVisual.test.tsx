import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CommunityProductDetail, CommunityProductList } from './CommunityVisual';
import { catalogItemToDisplay } from './display';
import type { PluginCatalogItem } from '../api/pluginMarket';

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
