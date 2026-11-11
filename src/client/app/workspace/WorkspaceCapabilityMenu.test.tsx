import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it } from 'vitest';
import { WorkspaceCapabilityMenu } from './WorkspaceCapabilityMenu';
import { UISurfaceProvider } from '@keeco/shared/pluginUI/index';
import { createApplicationUI } from '../plugins/runtime';

function Location() {
  const location = useLocation();
  return <output aria-label="地址">{location.pathname + location.search}</output>;
}
function show(path = '/market/agents?keyword=retained') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceCapabilityMenu active />
      <button>其他入口</button>
      <Location />
    </MemoryRouter>
  );
}
it('opens application categories on hover and navigates to external apps', async () => {
  show();
  fireEvent.mouseEnter(screen.getByRole('button', { name: '能力' }));
  expect(await screen.findByRole('menu', { name: '能力分类' })).toBeTruthy();
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    '全部',
    '内置应用',
    '系统应用',
    '外部应用'
  ]);
  expect(screen.getByRole('menuitem', { name: '全部' }).getAttribute('href')).toBe(
    '/market?category=all'
  );
  fireEvent.click(screen.getByRole('menuitem', { name: '外部应用' }));
  expect(screen.getByLabelText('地址').textContent).toBe('/market/external-apps');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '能力' }).getAttribute('aria-expanded')).toBe('false')
  );
});
it('supports click, keyboard traversal, Escape focus restoration and outside dismissal', async () => {
  show();
  const trigger = screen.getByRole('button', { name: '能力' });
  fireEvent.click(trigger);
  await screen.findByRole('menu', { name: '能力分类' });
  fireEvent.keyDown(trigger, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '全部' }));
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '内置应用' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByRole('button', { name: '其他入口' }));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it.each([
  ['/market', '内置应用'],
  ['/market/system-apps', '内置应用'],
  ['/market?category=system-app&search=日程', '内置应用'],
  ['/market/os-apps', '系统应用'],
  ['/market/builtin-apps', '内置应用'],
  ['/market/external-apps', '外部应用'],
  ['/market/agents', '全部'],
  ['/market/skills', '全部'],
  ['/market/workflows', '全部'],
  ['/market/models', '全部'],
  ['/market/plugins', '全部'],
  ['/market/agents/detail?id=existing', '全部'],
  ['/market/models/detail?id=existing', '全部'],
  ['/market/workflows/detail?id=existing', '全部'],
  ['/market/models/detail?category=os-app', '系统应用'],
  ['/market/workflows/detail?category=system-app', '内置应用']
])('marks the correct category for %s', async (path, label) => {
  show(path);
  fireEvent.click(screen.getByRole('button', { name: '能力' }));
  expect((await screen.findByRole('menuitem', { name: label })).getAttribute('aria-current')).toBe(
    'page'
  );
});

it('keeps the four store views when a runtime plugin contributes a legacy market tab', async () => {
  const runtime = createApplicationUI();
  try {
    await runtime.reconcile({
      bindings: [
        { pluginKey: 'keeco.office', version: '0.1.0', active: true, generation: 'office' }
      ]
    });
    render(
      <MemoryRouter initialEntries={['/market/templates']}>
        <UISurfaceProvider value={runtime.registry}>
          <WorkspaceCapabilityMenu active />
        </UISurfaceProvider>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: '能力' }));
    const entry = await screen.findByRole('menuitem', { name: '内置应用' });
    expect(entry.getAttribute('aria-current')).toBe('page');
    expect(entry.getAttribute('href')).toBe('/market/builtin-apps');
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);
    expect(screen.queryByRole('menuitem', { name: '模板' })).toBeNull();
  } finally {
    await runtime.dispose();
  }
});

it('shows available updates on the existing capability trigger only', () => {
  render(
    <MemoryRouter>
      <WorkspaceCapabilityMenu active updateCount={2} />
    </MemoryRouter>
  );
  expect(screen.getByTitle('2 个应用可更新').textContent).toContain('2');
  expect(screen.queryByRole('button', { name: '更新' })).toBeNull();
});
