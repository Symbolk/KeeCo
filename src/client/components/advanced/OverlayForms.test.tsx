import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Form, Input } from '../basic/primitives';
import { DrawerForm, ModalForm } from './OverlayForms';

it.each(['modal', 'drawer'] as const)(
  'preserves %s form submission in the shared responsive shell',
  async (kind) => {
    const finish = vi.fn().mockResolvedValue(true);
    const Host = kind === 'modal' ? ModalForm : DrawerForm;
    render(
      <Host
        open
        title="配置"
        overlaySize="standard"
        onFinish={finish}
        submitter={{ searchConfig: { submitText: '保存配置' } }}
      >
        <Form.Item name="name" initialValue="示例">
          <Input aria-label="配置名称" />
        </Form.Item>
      </Host>
    );
    const dialog = await screen.findByRole('dialog', { name: '配置' });
    expect(dialog.closest(`.keeco-overlay-${kind}`)).not.toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '配置名称' }), {
      target: { value: '已修改' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() =>
      expect(finish).toHaveBeenCalledWith(expect.objectContaining({ name: '已修改' }))
    );
  }
);
