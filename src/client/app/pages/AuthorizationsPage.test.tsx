import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import AuthorizationsPage from './AuthorizationsPage';
const identity = vi.hoisted(() => ({ account: 'owner' }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: identity.account, id: identity.account } })
}));
vi.mock('../permissions/CapabilityAuthorizationPage', () => ({
  default: ({ active, embedded }: { active: boolean; embedded: boolean }) => {
    const [query, setQuery] = useState('');
    return (
      <section aria-label="授权目录" data-active={active} data-embedded={embedded}>
        <input
          aria-label="目录筛选"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </section>
    );
  }
}));
vi.mock('../permissions/PendingAuthorizations', () => ({
  PendingAuthorizations: ({ active }: { active: boolean }) => (
    <section aria-label="待批内容" data-active={active} />
  )
}));
function Location() {
  return <output aria-label="当前地址">{useLocation().search}</output>;
}
function setup(entry: string) {
  const tree = (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <MemoryRouter initialEntries={[entry]}>
        <AuthorizationsPage />
        <Location />
      </MemoryRouter>
    </ConfigProvider>
  );
  const result = render(tree);
  return () =>
    result.rerender(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <MemoryRouter initialEntries={[entry]}>
          <AuthorizationsPage />
          <Location />
        </MemoryRouter>
      </ConfigProvider>
    );
}
afterEach(() => {
  cleanup();
  identity.account = 'owner';
});
it('keeps one heading and preserves authorization context when switching decision views', () => {
  setup('/authorizations?executorKey=external%3Acodex&capability=project.read');
  expect(screen.getAllByRole('heading')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: '授权' })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '目录筛选' }), {
    target: { value: '项目' }
  });
  fireEvent.click(screen.getByRole('tab', { name: '等待我决定' }));
  expect(screen.queryByRole('textbox', { name: '目录筛选' })).toBeNull();
  expect(screen.getByRole('region', { name: '待批内容' }).dataset.active).toBe('true');
  expect(screen.getByLabelText('当前地址').textContent).toContain('view=waiting');
  fireEvent.click(screen.getByRole('tab', { name: '谁可以做什么' }));
  expect((screen.getByRole('textbox', { name: '目录筛选' }) as HTMLInputElement).value).toBe(
    '项目'
  );
  const params = new URLSearchParams(screen.getByLabelText('当前地址').textContent ?? '');
  expect(params.get('executorKey')).toBe('external:codex');
  expect(params.get('capability')).toBe('project.read');
  expect(params.has('view')).toBe(false);
});
it('restores the decision view from its URL with the catalog inactive', () => {
  setup('/authorizations?view=waiting');
  expect(screen.getByRole('tab', { name: '等待我决定' }).getAttribute('aria-selected')).toBe(
    'true'
  );
  expect(screen.getByRole('region', { name: '授权目录', hidden: true }).dataset.active).toBe(
    'false'
  );
});
it('drops the previous account catalog state when the authenticated account changes', () => {
  const update = setup('/authorizations');
  fireEvent.change(screen.getByRole('textbox', { name: '目录筛选' }), {
    target: { value: '上一账号的查询' }
  });
  identity.account = 'another-owner';
  update();
  expect((screen.getByRole('textbox', { name: '目录筛选' }) as HTMLInputElement).value).toBe('');
});
