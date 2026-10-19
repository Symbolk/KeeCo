import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CatalogItem } from '../advanced/CatalogItem';
import { EnterpriseResourceMark } from './EnterpriseResourceMark';
afterEach(cleanup);
it.each([
  [false, false, null, 0],
  [true, false, '企业资源', 1],
  [false, true, '已设置安全规则', 1],
  [true, true, '企业资源 · 已设置安全规则', 2]
] as const)(
  'separates provenance %s from configured security %s',
  (enterprise, securityConfigured, label, count) => {
    render(
      <EnterpriseResourceMark enterprise={enterprise} securityConfigured={securityConfigured} />
    );
    if (!label) expect(screen.queryByRole('img')).toBeNull();
    else
      expect(screen.getByRole('img', { name: label }).querySelectorAll('svg')).toHaveLength(count);
  }
);
it('does not infer a security rule from enterprise ownership', () => {
  render(<EnterpriseResourceMark enterprise />);
  const mark = screen.getByRole('img', { name: '企业资源' });
  expect(mark.querySelectorAll('svg')).toHaveLength(1);
  expect(mark.querySelector('.lucide-shield-check')).toBeNull();
});
it('places enterprise markers after the catalog content and before optional actions', () => {
  const view = render(
    <CatalogItem
      item={{
        title: '资源',
        description: '',
        source: '企业',
        icon: null,
        enterpriseProvided: true
      }}
      actions={<button>选择</button>}
    />
  );
  const children = [...view.container.firstElementChild!.children];
  expect(children.indexOf(screen.getByRole('img'))).toBeGreaterThan(
    children.findIndex((node) => node.classList.contains('catalog-item__content'))
  );
  expect(children.indexOf(screen.getByRole('img'))).toBeLessThan(
    children.findIndex((node) => node.classList.contains('catalog-item__actions'))
  );
});
