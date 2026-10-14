import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App, Drawer, Modal } from './Overlays';
import { Button } from './Controls';

describe('shared overlay behavior', () => {
  it('honors an explicit main action without changing cancellation or default confirmation', async () => {
    const confirm = vi.fn();
    render(
      <Modal
        open
        title="继续认证"
        okText="重新登录"
        cancelText="稍后"
        okButtonProps={{ variant: 'solid' }}
        onOk={confirm}
      />
    );
    const action = await screen.findByRole('button', { name: '重新登录' });
    expect(action.classList.contains('ant-btn-variant-solid')).toBe(true);
    expect(
      screen.getByRole('button', { name: '稍后' }).classList.contains('ant-btn-variant-text')
    ).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(action);
    expect(confirm).toHaveBeenCalledOnce();
  });
  it('preserves legacy danger semantics without a filled confirmation button', async () => {
    render(<Modal open title="注销确认" okType="danger" okText="确认注销" />);
    const dialog = await screen.findByRole('dialog', { name: '注销确认' });
    const confirm = within(dialog).getByRole('button', { name: '确认注销' });
    expect(confirm.classList.contains('ant-btn-color-dangerous')).toBe(true);
    expect(confirm.classList.contains('ant-btn-variant-text')).toBe(true);
  });
  it('keeps content, cancellation and semantic sizing in the shared modal', async () => {
    const cancel = vi.fn();
    render(
      <Modal open title="预览" overlaySize="full" onCancel={cancel}>
        <p>预览内容</p>
      </Modal>
    );
    const dialog = await screen.findByRole('dialog', { name: '预览' });
    expect(dialog.style.width).toContain('80rem');
    expect(dialog.style.width).toContain('100%');
    expect(dialog.classList.contains('keeco-overlay-modal')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('uses shared sizing for drawers and keeps close handlers', async () => {
    const close = vi.fn();
    render(
      <Drawer open title="详情" overlaySize="wide" onClose={close}>
        详情内容
      </Drawer>
    );
    await screen.findByRole('dialog', { name: '详情' });
    const root = document.querySelector('.keeco-overlay-drawer');
    expect(root?.querySelector('.ant-drawer-content-wrapper')?.getAttribute('style')).toContain(
      '--keeco-drawer-width'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledOnce();
  });
  it('routes App confirmations through the same responsive shell and preserves async callbacks', async () => {
    const confirmed = vi.fn().mockResolvedValue(undefined);
    function Confirm() {
      const { modal } = App.useApp();
      return (
        <Button
          onClick={() =>
            modal.confirm({
              title: '退出确认',
              content: '保留个人数据',
              onOk: confirmed,
              okType: 'danger',
              okText: '确认退出'
            })
          }
        >
          退出
        </Button>
      );
    }
    render(
      <App>
        <Confirm />
      </App>
    );
    fireEvent.click(screen.getByRole('button', { name: '退出' }));
    const dialog = await screen.findByRole('dialog', { name: '退出确认' });
    expect(dialog.classList.contains('keeco-overlay-modal')).toBe(true);
    expect(confirmed).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: '确认退出' }).classList.contains('ant-btn-color-dangerous')
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '确认退出' }));
    await waitFor(() => expect(confirmed).toHaveBeenCalledOnce());
  });
});
