import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Form, Button } from '@keeco/components/basic';
import { AssetLocalizationFields } from '../components/advanced/AssetLocalizationFields';
import { LocalizedTextInput } from '../components/advanced/LocalizedTextInput';
import { assetDisplayView } from './assetLocalization';
import { assetLocalization } from '@keeco/contracts';
import { createRef } from 'react';
import type { FormInstance } from 'antd';
afterEach(cleanup);

it.each(['asset', 'localized'] as const)(
  'keeps %s translations valid when a mounted editor loads legacy records and resets',
  async (kind) => {
    const save = vi.fn();
    const change = vi.fn((_changed, values) => assetLocalization(values));
    const form = createRef<FormInstance>();
    render(
      <Form
        ref={form}
        initialValues={{
          name: 'first',
          i18n: { defaultLocale: 'en', translations: { en: { name: 'First' } } }
        }}
        onFinish={() => save(form.current!.getFieldsValue(true))}
        onValuesChange={change}
      >
        {kind === 'asset' ? (
          <AssetLocalizationFields />
        ) : (
          <Form.Item name="name">
            <LocalizedTextInput label="名称" />
          </Form.Item>
        )}
        <Button htmlType="submit">保存加载资料</Button>
      </Form>
    );
    for (const name of ['second', 'reopened']) {
      if (name === 'reopened') act(() => form.current!.resetFields());
      act(() => form.current!.setFieldsValue({ name, i18n: undefined }));
      fireEvent.change(
        screen.getByLabelText(kind === 'asset' ? '显示名称 · 简体中文' : '名称 · 简体中文'),
        { target: { value: '新译文' } }
      );
      expect(change.mock.results.at(-1)?.value).toMatchObject({
        name,
        i18n: { defaultLocale: 'zh-CN', translations: { 'zh-CN': { name: '新译文' } } }
      });
      fireEvent.click(screen.getByText('保存加载资料'));
      await waitFor(() => expect(save).toHaveBeenCalled());
      const submitted = save.mock.calls.at(-1)![0];
      expect(() => assetLocalization(submitted)).not.toThrow();
      expect(assetLocalization(submitted)).toMatchObject({
        name,
        i18n: { defaultLocale: 'zh-CN', translations: { 'zh-CN': { name: '新译文' } } }
      });
      expect(assetLocalization(submitted).i18n?.translations ?? {}).not.toHaveProperty('en.name');
      save.mockClear();
    }
  }
);

it.each(['asset', 'localized'] as const)(
  'submits legacy scalar fields with untouched %s translations as valid asset metadata',
  async (kind) => {
    const save = vi.fn();
    const form = createRef<FormInstance>();
    render(
      <Form
        ref={form}
        initialValues={{ name: 'legacy-name', description: 'Original text' }}
        onFinish={() => save(form.current!.getFieldsValue(true))}
      >
        {kind === 'asset' ? (
          <AssetLocalizationFields />
        ) : (
          <Form.Item name="name">
            <LocalizedTextInput label="名称" />
          </Form.Item>
        )}
        <Button htmlType="submit">保存旧资料</Button>
      </Form>
    );
    fireEvent.click(screen.getByText('保存旧资料'));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const submitted = save.mock.calls[0]![0];
    expect(() => assetLocalization(submitted)).not.toThrow();
    const normalized = assetLocalization(submitted);
    expect(normalized.name).toBe('legacy-name');
    expect(normalized.i18n?.translations ?? {}).not.toHaveProperty('zh-CN.name');
    expect(normalized.i18n?.translations ?? {}).not.toHaveProperty('en.name');
  }
);

it.each([false, true])(
  'keeps nested translation ownership on untouched submit (existing dictionary: %s)',
  async (existing) => {
    const save = vi.fn();
    const form = createRef<FormInstance>();
    render(
      <Form
        ref={form}
        initialValues={{
          presentation: {
            name: 'nested-name',
            ...(existing
              ? {
                  i18n: {
                    defaultLocale: 'ja',
                    translations: { ja: { name: '表示名' }, 'zh-CN': { name: '' } }
                  }
                }
              : {})
          }
        }}
        onFinish={() => save(form.current!.getFieldsValue(true))}
      >
        <Form.Item name={['presentation', 'name']}>
          <LocalizedTextInput label="名称" translationPath={['presentation', 'i18n']} />
        </Form.Item>
        <Button htmlType="submit">保存嵌套资料</Button>
      </Form>
    );
    fireEvent.click(screen.getByText('保存嵌套资料'));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const submitted = save.mock.calls[0]![0];
    expect(submitted).not.toHaveProperty('i18n');
    expect(() => assetLocalization(submitted.presentation)).not.toThrow();
    const normalized = assetLocalization(submitted.presentation);
    expect(normalized.name).toBe('nested-name');
    if (existing) {
      expect(normalized.i18n).toMatchObject({
        defaultLocale: 'ja',
        translations: { ja: { name: '表示名' }, 'zh-CN': { name: '' } }
      });
    } else {
      expect(normalized.i18n?.translations ?? {}).not.toHaveProperty('zh-CN.name');
    }
    expect(normalized.i18n?.translations ?? {}).not.toHaveProperty('en.name');
  }
);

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
