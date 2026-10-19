import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeWordListMenu, OfficeWordUnderlineMenu } from './OfficeWordStyleMenus';
import { OfficeToolbarPopover } from './OfficeToolbarPopover';
import { OfficeViewActive } from './officeViewState';

afterEach(cleanup);

it('separates underline toggling from selecting a line style without enabling unsupported styles', async () => {
  const toggle = vi.fn();
  const single = vi.fn();
  render(
    <OfficeWordUnderlineMenu
      action={<button onClick={toggle}>下划线</button>}
      disabled={false}
      underlined={false}
      onSingle={single}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '下划线' }));
  expect(toggle).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '下划线 更多选项' }));
  const options = await screen.findByRole('group', { name: '下划线样式' });
  expect(within(options).getAllByRole('button')).toHaveLength(8);
  // AntD may inject a style prop into child elements; line type must survive that injection.
  expect(new Set([...options.querySelectorAll('svg')].map((svg) => svg.innerHTML)).size).toBe(8);
  const pending = within(options).getByRole('button', { name: '双下划线' });
  expect(pending.hasAttribute('disabled')).toBe(true);
  fireEvent.click(pending);
  expect(single).not.toHaveBeenCalled();
  fireEvent.click(within(options).getByRole('button', { name: '单下划线' }));
  expect(single).toHaveBeenCalledTimes(1);
  expect(toggle).toHaveBeenCalledTimes(1);
});

it('dismisses only the inner gallery on Escape and removes nested galleries when switching tabs', async () => {
  const workspace = (active: boolean) => (
    <OfficeViewActive.Provider value={active}>
      <OfficeToolbarPopover trigger={(open) => <button aria-expanded={open}>更多工具</button>}>
        <OfficeWordListMenu kind="number" />
      </OfficeToolbarPopover>
    </OfficeViewActive.Provider>
  );
  const mounted = render(workspace(true));
  fireEvent.click(screen.getByRole('button', { name: '更多工具' }));
  const trigger = await screen.findByRole('button', { name: '数字编号 更多选项' });
  fireEvent.click(trigger);
  const gallery = await screen.findByRole('group', { name: '数字编号样式' });
  expect(within(gallery).getAllByRole('button')).toHaveLength(12);
  expect(
    within(gallery)
      .getAllByRole('button')
      .every((button) => button.hasAttribute('disabled'))
  ).toBe(true);
  expect(
    within(gallery).getByRole('checkbox', { name: '自动编号列表' }).hasAttribute('disabled')
  ).toBe(true);
  fireEvent.keyDown(within(gallery).getByLabelText('无编号 · 此功能暂未接入'), { key: 'Escape' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(screen.getByRole('button', { name: '更多工具' }).getAttribute('aria-expanded')).toBe(
    'true'
  );
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(screen.getByRole('button', { name: '更多工具' }).getAttribute('aria-expanded')).toBe(
    'false'
  );
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '更多工具' }));
  fireEvent.click(screen.getByRole('button', { name: '更多工具' }));
  fireEvent.click(await screen.findByRole('button', { name: '数字编号 更多选项' }));
  mounted.rerender(workspace(false));
  expect(screen.queryByRole('group', { name: '数字编号样式' })).toBeNull();
});
