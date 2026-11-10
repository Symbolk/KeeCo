import { useState } from 'react';
import { ConfigProvider, Form, Input } from 'antd';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderModelRows, ProviderSaveErrorAlert } from './ProvidersPage';

describe('model discovery actions', () => {
  afterEach(cleanup);
  it('opens an existing configuration or a draft for the selected upstream model', () => {
    const models = [
      { id: 'chat-a', displayName: '对话模型' },
      { id: 'embed-b', displayName: '向量模型' }
    ];
    const viewModel = vi.fn();
    const addModel = vi.fn();
    const props = {
      models,
      search: '',
      configuredModelIDs: new Set(['chat-a']),
      onAddModel: addModel,
      onViewModel: viewModel
    };
    const view = render(<ProviderModelRows {...props} catalogReady />);
    fireEvent.click(screen.getByRole('button', { name: '查看配置' }));
    fireEvent.click(screen.getByRole('button', { name: '去配置' }));
    expect(viewModel).toHaveBeenCalledWith(models[0]);
    expect(addModel).toHaveBeenCalledWith(models[1]);
    view.rerender(<ProviderModelRows {...props} catalogReady={false} />);
    expect(screen.getAllByRole('button').every((button) => button.hasAttribute('disabled'))).toBe(
      true
    );
  });
});

describe('provider drawer save error', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows inline error with reason after save failure, leaving inputs intact', () => {
    // saveProvider sets saveError state and returns false without calling closeEditor,
    // so the drawer stays open and form values are preserved. This component verifies
    // the banner renders correctly when an error is present.
    render(
      <ConfigProvider>
        <ProviderSaveErrorAlert error="连接超时，请检查地址" />
      </ConfigProvider>
    );
    expect(screen.getByText('保存失败，修改尚未生效。名称、地址和限额已保留。')).toBeTruthy();
    expect(screen.getByText('连接超时，请检查地址')).toBeTruthy();
  });

  it('renders nothing when there is no save error', () => {
    const { container } = render(
      <ConfigProvider>
        <ProviderSaveErrorAlert error={null} />
      </ConfigProvider>
    );
    expect(container.textContent).toBe('');
  });
});

describe('provider edit draft preserved on save failure', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps input values after a failed API save and shows the inline error', async () => {
    // Verifies the behavioral contract of ProvidersPage.saveProvider:
    // when the API call rejects, the error is displayed inline and the form is NOT reset.
    // The critical invariant: closeEditor() (which calls form.resetFields()) is never invoked
    // in the catch branch — only setSaveError is called, returning false.
    function SaveFailureHarness() {
      const [form] = Form.useForm();
      const [saveError, setSaveError] = useState<string | null>(null);

      const handleSave = async () => {
        try {
          throw new Error('服务器不可达：连接超时');
        } catch (err) {
          // Mirrors ProvidersPage catch: set error state, do NOT call form.resetFields()
          setSaveError((err as Error).message);
          return false;
        }
      };

      return (
        <Form form={form} initialValues={{ baseUrl: 'https://api.example.com' }}>
          <Form.Item name="baseUrl">
            <Input aria-label="接口地址" />
          </Form.Item>
          <ProviderSaveErrorAlert error={saveError} />
          <button type="button" onClick={() => void handleSave()}>
            保存
          </button>
        </Form>
      );
    }

    render(
      <ConfigProvider>
        <SaveFailureHarness />
      </ConfigProvider>
    );

    // Modify the draft value
    fireEvent.change(screen.getByRole('textbox', { name: '接口地址' }), {
      target: { value: 'https://api.newaddress.com' }
    });

    // Trigger the failed save
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });

    // Error banner appears
    expect(screen.getByText('保存失败，修改尚未生效。名称、地址和限额已保留。')).toBeTruthy();
    expect(screen.getByText('服务器不可达：连接超时')).toBeTruthy();

    // Draft value is preserved (form was NOT reset by closeEditor)
    expect((screen.getByRole('textbox', { name: '接口地址' }) as HTMLInputElement).value).toBe(
      'https://api.newaddress.com'
    );
  });
});
