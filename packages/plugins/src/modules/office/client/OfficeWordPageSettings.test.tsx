import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { selectOption } from '@keeco/shared/test/selectOption';
import { OfficeWordPageSettings } from './OfficeWordPageSettings';
import { OfficeWordTools } from './OfficeWordTools';
import { OfficeViewActive } from './officeViewState';
import type { OfficeSession } from './useOfficeSession';

const layout = {
  pageSize: 'A4',
  orientation: 'portrait' as const,
  widthPt: 595.28,
  heightPt: 841.89,
  marginTopPt: 72,
  marginBottomPt: 72,
  marginLeftPt: 90,
  marginRightPt: 90
};
const number = (label: string) =>
  Number((screen.getByRole('spinbutton', { name: label }) as HTMLInputElement).value);
afterEach(cleanup);

it('converts display units without changing the physical margin or applying a document change', async () => {
  const close = vi.fn();
  render(<OfficeWordPageSettings layout={layout} onClose={close} />);
  expect(number('上')).toBe(2.54);
  await selectOption(screen.getByRole('combobox', { name: '上单位' }), '英寸');
  expect(number('上')).toBe(1);
  await selectOption(screen.getByRole('combobox', { name: '上单位' }), '毫米');
  expect(number('上')).toBe(25.4);
  await selectOption(screen.getByRole('combobox', { name: '上单位' }), '磅');
  expect(number('上')).toBe(72);
  expect((screen.getByRole('button', { name: '确定' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(close).toHaveBeenCalledTimes(1);
});

it('retains drafts between categories and updates dimensions for paper and orientation previews', async () => {
  render(<OfficeWordPageSettings layout={layout} onClose={() => {}} />);
  fireEvent.change(screen.getByRole('spinbutton', { name: '上' }), { target: { value: '3' } });
  fireEvent.click(screen.getByText('纸张', { exact: true }));
  await selectOption(screen.getByRole('combobox', { name: '纸张大小' }), 'A3');
  expect(number('宽度')).toBe(29.7);
  expect(number('高度')).toBe(41.99);
  fireEvent.click(screen.getByRole('button', { name: '横向' }));
  expect(number('宽度')).toBe(41.99);
  expect(number('高度')).toBe(29.7);
  expect(screen.getByRole('button', { name: '横向' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByText('布局', { exact: true }));
  await selectOption(screen.getByRole('combobox', { name: '节的起始位置' }), '偶数页');
  fireEvent.click(screen.getByRole('checkbox', { name: '首页不同' }));
  fireEvent.click(screen.getByText('页边距', { exact: true }));
  expect(number('上')).toBe(3);
  fireEvent.click(screen.getByText('布局', { exact: true }));
  expect((screen.getByRole('checkbox', { name: '首页不同' }) as HTMLInputElement).checked).toBe(
    true
  );
});

it('applies the drafted size, orientation and margins through setPageLayout when a document is open', () => {
  const run = vi.fn(),
    stage = vi.fn();
  const session = {
    document: { documentId: 'word', result: { inspect: { blocks: [], pageLayout: layout } } },
    values: {},
    staged: {},
    run,
    stage
  } as unknown as OfficeSession;
  const close = vi.fn();
  render(<OfficeWordPageSettings layout={layout} session={session} onClose={close} />);
  fireEvent.change(screen.getByRole('spinbutton', { name: '上' }), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: '确定' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledTimes(1);
  const [kind, payload] = run.mock.calls[0] as [string, { commands: unknown[] }];
  expect(kind).toBe('transact');
  expect(payload.commands).toHaveLength(1);
  const command = payload.commands[0] as {
    type: string;
    pageLayout: Record<string, number | string>;
  };
  expect(command.type).toBe('setPageLayout');
  expect(command.pageLayout.pageSize).toBe('A4');
  expect(command.pageLayout.orientation).toBe('portrait');
  expect(command.pageLayout.marginTopPt).toBeCloseTo(85.04, 2);
  expect(command.pageLayout.marginBottomPt).toBeCloseTo(72, 2);
  expect(command.pageLayout.marginLeftPt).toBeCloseTo(90, 2);
  expect(command.pageLayout.marginRightPt).toBeCloseTo(90, 2);
  expect(stage).not.toHaveBeenCalled();
});

it('sends explicit page dimensions for paper presets the engine has no name for', async () => {
  const run = vi.fn(),
    stage = vi.fn();
  const session = {
    document: { documentId: 'word', result: { inspect: { blocks: [], pageLayout: layout } } },
    values: {},
    staged: {},
    run,
    stage
  } as unknown as OfficeSession;
  render(<OfficeWordPageSettings layout={layout} session={session} onClose={() => {}} />);
  fireEvent.click(screen.getByText('纸张', { exact: true }));
  await selectOption(screen.getByRole('combobox', { name: '纸张大小' }), 'A3');
  fireEvent.click(screen.getByRole('button', { name: '确定' }));
  const [, payload] = run.mock.calls[0] as [string, { commands: unknown[] }];
  const command = payload.commands[0] as { pageLayout: Record<string, unknown> };
  expect(command.pageLayout.pageSize).toBeUndefined();
  expect(command.pageLayout.widthPt).toBeCloseTo(29.7 / (2.54 / 72), 2);
  expect(command.pageLayout.heightPt).toBeCloseTo(41.99 / (2.54 / 72), 2);
});

it('preserves custom dimensions close to A4', () => {
  const run = vi.fn();
  const session = { run } as unknown as OfficeSession;
  render(<OfficeWordPageSettings layout={layout} session={session} onClose={() => {}} />);
  fireEvent.click(screen.getByText('纸张', { exact: true }));
  fireEvent.change(screen.getByRole('spinbutton', { name: '宽度' }), {
    target: { value: '21.1' }
  });
  fireEvent.click(screen.getByRole('button', { name: '确定' }));
  const command = run.mock.calls[0][1].commands[0];
  expect(command.pageLayout.pageSize).toBeUndefined();
  expect(command.pageLayout.widthPt).toBeCloseTo(21.1 / (2.54 / 72), 5);
  expect(command.pageLayout.heightPt).toBeCloseTo(layout.heightPt, 5);
});

it.each(['纵向', '横向'])('recognizes saved A3 paper when reopened in %s', async (orientation) => {
  // The engine names only A4/Letter and stores other sizes in 0.05 pt increments.
  const saved = {
    ...layout,
    pageSize: 'custom',
    orientation: orientation === '纵向' ? ('portrait' as const) : ('landscape' as const),
    widthPt: orientation === '纵向' ? 841.9 : 1190.25,
    heightPt: orientation === '纵向' ? 1190.25 : 841.9
  };
  const run = vi.fn();
  const session = { run } as unknown as OfficeSession;
  const { unmount } = render(
    <OfficeWordPageSettings layout={layout} session={session} onClose={() => {}} />
  );
  fireEvent.click(screen.getByText('纸张', { exact: true }));
  await selectOption(screen.getByRole('combobox', { name: '纸张大小' }), 'A3');
  fireEvent.click(screen.getByRole('button', { name: orientation }));
  fireEvent.click(screen.getByRole('button', { name: '确定' }));
  const command = run.mock.calls[0][1].commands[0];
  expect(command.pageLayout.widthPt).toBeCloseTo(saved.widthPt, 0);
  expect(command.pageLayout.heightPt).toBeCloseTo(saved.heightPt, 0);
  unmount();
  render(<OfficeWordPageSettings layout={saved} session={session} onClose={() => {}} />);
  fireEvent.click(screen.getByText('纸张', { exact: true }));
  expect(
    within(screen.getByRole('combobox', { name: '纸张大小' }).parentElement!).getByText('A3')
  ).toBeTruthy();
});

it('labels unmatched saved dimensions as 自定义 without snapping to A4', () => {
  render(
    <OfficeWordPageSettings
      layout={{ ...layout, pageSize: 'custom', widthPt: 21.1 / (2.54 / 72) }}
      onClose={() => {}}
    />
  );
  fireEvent.click(screen.getByText('纸张', { exact: true }));
  expect(
    within(screen.getByRole('combobox', { name: '纸张大小' }).parentElement!).getByText('自定义')
  ).toBeTruthy();
  expect(number('宽度')).toBe(21.1);
});

it('opens the same panel from compact and professional tools and discards drafts on document deactivation', async () => {
  const run = vi.fn(),
    stage = vi.fn();
  const session = {
    document: { documentId: 'word', result: { inspect: { blocks: [], pageLayout: layout } } },
    values: {},
    staged: {},
    run,
    stage
  } as unknown as OfficeSession;
  const view = (active: boolean, expanded = false) => (
    <OfficeViewActive.Provider value={active}>
      <OfficeWordTools session={session} expanded={expanded} onFocusBlock={() => {}} />
    </OfficeViewActive.Provider>
  );
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: '菜单' }));
  fireEvent.mouseEnter(await screen.findByRole('menuitem', { name: /^页面/ }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '页面设置' }));
  const dialog = await screen.findByRole('dialog', { name: '页面设置' });
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: '上' }), {
    target: { value: '5' }
  });
  rerender(view(false));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  rerender(view(true, true));
  fireEvent.click(screen.getByRole('tab', { name: '页面' }));
  fireEvent.click(screen.getByRole('button', { name: '页面设置' }));
  expect(await screen.findByRole('dialog', { name: '页面设置' })).toBeTruthy();
  expect(number('上')).toBe(2.54);
  expect(run).not.toHaveBeenCalled();
  expect(stage).not.toHaveBeenCalled();
});
