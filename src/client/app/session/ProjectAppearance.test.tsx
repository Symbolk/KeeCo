import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { ConfigProvider, Modal } from '@keeco/components/basic';
import { defaultProjectAppearance, type ProjectAppearance } from '@keeco/contracts';
import { ProjectAppearancePicker } from './ProjectAppearance';

afterEach(cleanup);
function Harness({ onCancel = () => {} }: { onCancel?: () => void }) {
  const [appearance, setAppearance] = useState<ProjectAppearance>(defaultProjectAppearance);
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <Modal open title="创建项目" onCancel={onCancel}>
        <ProjectAppearancePicker value={appearance} onChange={setAppearance} />
        <output data-testid="appearance">{JSON.stringify(appearance)}</output>
      </Modal>
    </ConfigProvider>
  );
}

it('searches icons, keeps color selections and restores focus after choosing', async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: '选择项目图标和颜色' }));
  fireEvent.click(await screen.findByRole('button', { name: '紫色' }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索图标或表情' }), {
    target: { value: 'rocket' }
  });
  fireEvent.click(screen.getByRole('button', { name: '火箭' }));
  await waitFor(() => expect(screen.queryByRole('textbox', { name: '搜索图标或表情' })).toBeNull());
  expect(JSON.parse(screen.getByTestId('appearance').textContent!)).toEqual({
    kind: 'icon',
    value: 'rocket',
    color: 'purple'
  });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '选择项目图标和颜色' }));
  fireEvent.click(screen.getByRole('button', { name: '选择项目图标和颜色' }));
  expect((await screen.findByRole('button', { name: '紫色' })).getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(screen.getByRole('button', { name: '火箭' }).getAttribute('aria-pressed')).toBe('true');
});

it('supports emoji and reset, and consumes Escape without dismissing the project', async () => {
  const onCancel = vi.fn();
  render(<Harness onCancel={onCancel} />);
  fireEvent.click(screen.getByRole('button', { name: '选择项目图标和颜色' }));
  fireEvent.click(await screen.findByRole('tab', { name: '表情符号' }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索图标或表情' }), {
    target: { value: '不存在的表情' }
  });
  expect(screen.getByText('没有匹配的图标或表情').getAttribute('role')).toBe('status');
  fireEvent.change(screen.getByRole('textbox', { name: '搜索图标或表情' }), {
    target: { value: '火箭' }
  });
  fireEvent.click(
    within(screen.getByRole('group', { name: '表情符号' })).getByRole('button', { name: '火箭' })
  );
  expect(JSON.parse(screen.getByTestId('appearance').textContent!)).toEqual({
    kind: 'emoji',
    value: '🚀',
    color: 'default'
  });
  fireEvent.click(screen.getByRole('button', { name: '选择项目图标和颜色' }));
  fireEvent.keyDown(await screen.findByRole('textbox', { name: '搜索图标或表情' }), {
    key: 'Escape'
  });
  expect(onCancel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '选择项目图标和颜色' }));
  fireEvent.click(await screen.findByRole('button', { name: '恢复默认图标' }));
  expect(JSON.parse(screen.getByTestId('appearance').textContent!)).toEqual(
    defaultProjectAppearance
  );
});
