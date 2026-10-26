import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Form, Button } from '@keeco/components/basic';
import { AssetLocalizationFields } from '../components/advanced/AssetLocalizationFields';
import { LocalizedTextInput } from '../components/advanced/LocalizedTextInput';
import { assetDisplayView } from './assetLocalization';
afterEach(cleanup);

it('edits translations independently and submits scalar fields with the complete owner dictionary', async () => {
  const save = vi.fn();
  render(
    <Form
      initialValues={{
        name: 'read-files',
        description: 'Standard description',
        i18n: {
          defaultLocale: 'en',
          translations: { en: { name: 'Read files' }, 'zh-CN': { description: '读取授权文件' } }
        }
      }}
      onFinish={save}
    >
      <AssetLocalizationFields />
      <Button htmlType="submit">保存测试</Button>
    </Form>
  );
  const chinese = screen.getByLabelText('显示名称 · 简体中文');
  fireEvent.change(chinese, { target: { value: '读取文件' } });
  fireEvent.click(screen.getByText('保存测试'));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const saved = save.mock.calls[0]![0];
  expect(saved).toMatchObject({
    name: 'read-files',
    description: 'Standard description',
    i18n: {
      defaultLocale: 'en',
      translations: {
        en: { name: 'Read files' },
        'zh-CN': { name: '读取文件', description: '读取授权文件' }
      }
    }
  });
  expect(assetDisplayView(saved, 'ja')).toMatchObject({
    name: 'Read files',
    description: 'Standard description'
  });
});

it('keeps nested presentation translations with their owner while editing a scalar value', async () => {
  const save = vi.fn();
  render(
    <Form
      onFinish={save}
      initialValues={{
        releaseNotes: 'Standard release note',
        i18n: {
          defaultLocale: 'en',
          translations: {
            en: { releaseNotes: 'Release notes' },
            'zh-CN': { releaseNotes: '更新说明' }
          }
        }
      }}
    >
      <Form.Item name="releaseNotes">
        <LocalizedTextInput field="releaseNotes" label="更新说明" />
      </Form.Item>
      <Button htmlType="submit">提交测试</Button>
    </Form>
  );
  fireEvent.change(screen.getByLabelText('更新说明 · English'), {
    target: { value: 'Updated notes' }
  });
  fireEvent.click(screen.getByText('提交测试'));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]![0]).toMatchObject({
    releaseNotes: 'Standard release note',
    i18n: {
      defaultLocale: 'en',
      translations: { en: { releaseNotes: 'Updated notes' }, 'zh-CN': { releaseNotes: '更新说明' } }
    }
  });
});
