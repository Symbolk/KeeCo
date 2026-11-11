import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AppStoreManagementView } from './AppStoreManagementView';

vi.mock('./AppStoreManagement', () => ({
  AppStoreManagement: ({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) => (
    <button onClick={() => onDirtyChange(true)}>模拟填写草稿</button>
  )
}));
afterEach(cleanup);
function Location() {
  const location = useLocation();
  return <output aria-label="当前位置">{location.search}</output>;
}
it('preserves a dirty contribution until the user explicitly discards it', async () => {
  render(
    <MemoryRouter initialEntries={['/market?manage=store&search=文档']}>
      <Location />
      <AppStoreManagementView
        params={new URLSearchParams('manage=store&search=文档')}
        queryScope={['test']}
      />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByText('模拟填写草稿'));
  fireEvent.click(screen.getByRole('link', { name: '我的应用' }));
  expect(screen.getByLabelText('当前位置').textContent).toContain('manage=store');
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText('当前位置').textContent).toContain('manage=store');
  fireEvent.click(screen.getByRole('link', { name: '我的应用' }));
  fireEvent.click(await screen.findByRole('button', { name: '放弃并离开' }));
  expect(screen.getByLabelText('当前位置').textContent).toContain('section=installed');
  expect(new URLSearchParams(screen.getByLabelText('当前位置').textContent!).get('search')).toBe(
    '文档'
  );
});
