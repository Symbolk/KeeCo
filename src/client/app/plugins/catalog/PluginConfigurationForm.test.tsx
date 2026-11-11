import { ComponentsProvider } from '@keeco/components/basic';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginConfigurationView } from '../../../shared/api/pluginConfigurationTypes';
import { PluginConfigurationForm } from './PluginConfigurationForm';

afterEach(async () => {
  cleanup();
  // Ant Design's field-status hook settles on the next animation frame.
  // Let that queued work finish before Vitest tears down the jsdom window.
  await new Promise((resolve) => setTimeout(resolve, 20));
});

function configurationView(): PluginConfigurationView {
  return {
    installationHandle: 'installation-alpha',
    packageKey: 'tlaic.search',
    pluginKey: 'search',
    schemaDigest: `sha256:${'a'.repeat(64)}`,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['api_key', 'endpoint'],
      properties: {
        api_key: { type: 'string', title: 'API Key', writeOnly: true, minLength: 1 },
        endpoint: { type: 'string', title: '服务地址', format: 'uri' }
      }
    },
    bindings: [],
    configuration: {
      present: true,
      scope: 'user',
      status: 'active',
      controlVersion: 2,
      configuredFields: ['api_key']
    },
    effective: {
      source: 'mixed',
      resolutionDigest: `sha256:${'b'.repeat(64)}`,
      configuredFields: ['api_key', 'endpoint'],
      overrideFields: ['api_key'],
      inheritedFields: ['endpoint']
    }
  };
}

describe('PluginConfigurationForm', () => {
  it('requires danger confirmation and retains a failed disable operation for retry', async () => {
    const disable = vi
      .fn()
      .mockRejectedValueOnce(new Error('暂时不可用'))
      .mockResolvedValue(undefined);
    render(
      <ComponentsProvider theme={{ token: { motion: false } }}>
        <PluginConfigurationForm
          configuration={configurationView()}
          scope="self"
          onSave={vi.fn()}
          onValidate={vi.fn()}
          onDisable={disable}
          onDelete={vi.fn()}
        />
      </ComponentsProvider>
    );
    const trigger = screen.getByRole('button', { name: '停用' });
    expect(trigger.classList.contains('ant-btn-color-dangerous')).toBe(true);
    fireEvent.click(trigger);
    let dialog = await screen.findByRole('dialog', { name: '停用当前配置？' });
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(disable).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    dialog = await screen.findByRole('dialog', { name: '停用当前配置？' });
    fireEvent.click(within(dialog).getByRole('button', { name: '停用' }));
    await within(dialog).findByText('操作未完成，请重试。');
    fireEvent.click(within(dialog).getByRole('button', { name: '停用' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(disable).toHaveBeenCalledTimes(2);
  });
  it('shows effective values, submits only changes and explicitly clears a secret override', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const configuration = configurationView();
    configuration.valuesAvailable = true;
    configuration.configuration.values = {};
    configuration.effective.values = { endpoint: 'https://tenant.example' };
    render(
      <PluginConfigurationForm
        configuration={configuration}
        scope="self"
        onSave={save}
        onValidate={vi.fn()}
        onDisable={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect((screen.getByLabelText(/服务地址/) as HTMLInputElement).value).toBe(
      'https://tenant.example'
    );
    expect(
      (screen.getByLabelText(/API Key/, { selector: 'input' }) as HTMLInputElement).value
    ).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ api_key: null }));
  });
  it('never rehydrates a saved secret and preserves omitted saved or inherited fields', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <PluginConfigurationForm
        configuration={configurationView()}
        scope="self"
        onValidate={vi.fn().mockResolvedValue(undefined)}
        onSave={save}
        onDisable={vi.fn().mockResolvedValue(undefined)}
        onDelete={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const secret = screen.getByLabelText(/API Key/, { selector: 'input' }) as HTMLInputElement;
    expect(secret.value).toBe('');
    expect(secret.placeholder).toContain('已保存');
    expect(screen.getByText('个人覆盖')).toBeTruthy();
    expect(screen.getByText('继承租户')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({}));
    expect(secret.value).toBe('');
  });

  it('validates the effective saved configuration without re-entering secrets', async () => {
    const validate = vi.fn().mockResolvedValue(undefined);
    render(
      <PluginConfigurationForm
        configuration={configurationView()}
        scope="self"
        onValidate={validate}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onDisable={vi.fn().mockResolvedValue(undefined)}
        onDelete={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '验证配置' }));

    await waitFor(() => expect(validate).toHaveBeenCalledWith({}));
    expect(await screen.findByText('配置验证通过。')).toBeTruthy();
  });

  it('requires missing tenant fields before save', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const configuration = configurationView();
    configuration.configuration = {
      present: false,
      scope: 'tenant',
      status: 'unconfigured',
      controlVersion: 0,
      configuredFields: []
    };
    configuration.effective = {
      source: 'none',
      resolutionDigest: `sha256:${'c'.repeat(64)}`,
      configuredFields: [],
      overrideFields: [],
      inheritedFields: []
    };
    render(
      <PluginConfigurationForm
        configuration={configuration}
        scope="tenant"
        onValidate={vi.fn().mockResolvedValue(undefined)}
        onSave={save}
        onDisable={vi.fn().mockResolvedValue(undefined)}
        onDelete={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(screen.getAllByText('此配置项为必填项')).toHaveLength(2));
    expect(save).not.toHaveBeenCalled();
  });
  it.each(['pending', 'restart-required'] as const)(
    'shows %s instead of claiming the new profile is serving',
    async (applyOutcome) => {
      const configuration = configurationView();
      configuration.configurationScope = 'tenant';
      configuration.schema = {
        type: 'object',
        properties: {
          configurationAsset: { type: 'string', title: 'Profile YAML', format: 'multiline' }
        }
      };
      configuration.configuration.values = { configurationAsset: '[]' };
      configuration.configuration.configuredFields = ['configurationAsset'];
      const save = vi.fn().mockResolvedValue({ applyOutcome });
      render(
        <PluginConfigurationForm
          configuration={configuration}
          scope="tenant"
          onSave={save}
          onValidate={vi.fn()}
          onDisable={vi.fn()}
          onDelete={vi.fn()}
        />
      );
      const input = screen.getByLabelText('Profile YAML');
      expect(input.tagName).toBe('TEXTAREA');
      fireEvent.change(input, { target: { value: '- id: math\n  config: {factor: 4}' } });
      fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith({
          configurationAsset: '- id: math\n  config: {factor: 4}'
        })
      );
      expect(
        await screen.findByText(
          applyOutcome === 'pending'
            ? '配置已保存，启用插件后生效。'
            : '配置已保存，需要重启；当前仍使用原配置。'
        )
      ).toBeTruthy();
    }
  );
});
