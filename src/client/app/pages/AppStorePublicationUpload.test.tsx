import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import { AppStorePublicationUpload, preparePublicationInput } from './AppStorePublicationUpload';
import { pluginResourceManagementApi } from '@keeco/shared/api/pluginResourceManagement';
vi.mock('@keeco/shared/api/pluginResourceManagement', () => ({
  pluginResourceManagementApi: { submitPublication: vi.fn() }
}));
const metadata = {
  entryPath: 'skills/demo/SKILL.md',
  name: '测试技能',
  summary: '',
  publisherName: '作者',
  label: '1.0'
};
const selection = () => [
  { path: 'skills/demo/SKILL.md', file: new File(['# 技能'], 'SKILL.md') },
  { path: 'skills/demo/notes.txt', file: new File(['supporting content'], 'notes.txt') }
];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
it('reads all file bytes and preserves relative paths in an owner-only upload', async () => {
  const result = await preparePublicationInput(selection(), [metadata], 'upload:test');
  expect(result.visibility).toBe('owner');
  expect(result.components).toEqual([metadata]);
  expect(result.files.map((file) => file.path)).toEqual([
    'skills/demo/SKILL.md',
    'skills/demo/notes.txt'
  ]);
  expect(result.files[1]!.base64).toBe(btoa('supporting content'));
  expect(result.idempotencyKey).toBe('upload:test');
});
it.each([
  '../SKILL.md',
  '/SKILL.md',
  'skills//demo/SKILL.md',
  'skills/demo./SKILL.md',
  'skills/demo/秘密.md'
])('rejects unsupported path %s before any submission', async (path) => {
  await expect(
    preparePublicationInput([{ ...selection()[0]!, path }], [metadata], 'upload:test')
  ).rejects.toThrow();
});
it('rejects case-insensitive duplicates and missing component declarations without dropping files', async () => {
  await expect(
    preparePublicationInput(
      [...selection(), { ...selection()[0]!, path: 'skills/demo/skill.md' }],
      [metadata],
      'upload:test'
    )
  ).rejects.toThrow('重复');
  await expect(
    preparePublicationInput(
      [...selection(), { ...selection()[0]!, path: 'skills/second/SKILL.md' }],
      [metadata],
      'upload:test'
    )
  ).rejects.toThrow('每个技能入口');
});
it('rejects file count, individual size and total payload limits', async () => {
  await expect(
    preparePublicationInput(
      Array.from({ length: 513 }, (_, index) => ({
        file: new File(['a'], `${index}.txt`),
        path: `docs/${index}.txt`
      })),
      [metadata],
      'upload:test'
    )
  ).rejects.toThrow('512');
  const large = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'large.txt');
  await expect(
    preparePublicationInput([{ file: large, path: 'large.txt' }], [metadata], 'upload:test')
  ).rejects.toThrow('2 MiB');
  const maximum = new File([new Uint8Array(2 * 1024 * 1024)], 'maximum.txt');
  await expect(
    preparePublicationInput(
      [
        ...selection(),
        ...Array.from({ length: 8 }, (_, index) => ({ file: maximum, path: `docs/${index}.txt` }))
      ],
      [metadata],
      'upload:test'
    )
  ).rejects.toThrow('16 MiB');
});

it('prepares a complete multi-skill package and requires exactly one declaration per entry', async () => {
  const second = { ...metadata, entryPath: 'skills/second/SKILL.md', name: '第二个技能' };
  const files = [
    ...selection(),
    { path: second.entryPath, file: new File(['# Second skill'], 'SKILL.md') }
  ];
  const result = await preparePublicationInput(files, [metadata, second], 'upload:multi');
  expect(result.components).toEqual([metadata, second]);
  expect(result.files.map((file) => file.path)).toEqual(files.map((file) => file.path));
  for (const components of [[metadata], [metadata, metadata], [metadata, second, second]]) {
    await expect(preparePublicationInput(files, components, 'upload:invalid')).rejects.toThrow(
      '每个技能入口'
    );
  }
});

it('uploads multiple entries together and freezes every component after an ambiguous response', async () => {
  vi.mocked(pluginResourceManagementApi.submitPublication).mockRejectedValue(new Error('网络中断'));
  render(<AppStorePublicationUpload open onCancel={vi.fn()} onSubmitted={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [new File(['# First'], 'first.md'), new File(['# Second'], 'second.md')] }
  });
  fireEvent.change(screen.getByLabelText('文件路径 1'), { target: { value: metadata.entryPath } });
  fireEvent.change(screen.getByLabelText('文件路径 2'), {
    target: { value: 'skills/second/SKILL.md' }
  });
  fireEvent.click(screen.getByRole('button', { name: '添加技能入口' }));
  const components = [
    metadata,
    { ...metadata, entryPath: 'skills/second/SKILL.md', name: '第二个' }
  ];
  for (const [index, component] of components.entries()) {
    for (const [label, value] of [
      ['入口路径', component.entryPath],
      ['名称', component.name],
      ['版本', component.label],
      ['发布者', component.publisherName]
    ])
      fireEvent.change(screen.getAllByLabelText(label)[index]!, { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await screen.findByText('网络中断');
  expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledTimes(1);
  const payload = vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[0]![0];
  expect(payload.components).toEqual(components);
  expect(payload.files).toHaveLength(2);
  expect(
    screen.getAllByLabelText('名称').every((field) => (field as HTMLInputElement).disabled)
  ).toBe(true);
  expect((screen.getByRole('button', { name: '添加技能入口' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  fireEvent.click(screen.getByRole('button', { name: '重试上传' }));
  await waitFor(() =>
    expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledTimes(2)
  );
  expect(vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[1]![0]).toEqual(
    payload
  );
});

it('uses package-relative directory paths without dropping files or changing file selection paths', () => {
  render(<AppStorePublicationUpload open onCancel={vi.fn()} onSubmitted={vi.fn()} />);
  const files = [new File(['{}'], 'plugin.json'), new File(['# Skill'], 'SKILL.md')];
  Object.defineProperty(files[0], 'webkitRelativePath', { value: 'package/plugin.json' });
  Object.defineProperty(files[1], 'webkitRelativePath', { value: 'package/skills/demo/SKILL.md' });
  fireEvent.change(screen.getByLabelText('目录', { selector: 'input' }), { target: { files } });
  expect((screen.getByLabelText('文件路径 1') as HTMLInputElement).value).toBe('plugin.json');
  expect((screen.getByLabelText('文件路径 2') as HTMLInputElement).value).toBe(metadata.entryPath);
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [new File(['# Skill'], 'SKILL.md')] }
  });
  expect((screen.getByLabelText('文件路径 1') as HTMLInputElement).value).toBe('SKILL.md');
});

it('removes only selected entry metadata and keeps the complete file inventory and other draft', async () => {
  render(<AppStorePublicationUpload open onCancel={vi.fn()} onSubmitted={vi.fn()} />);
  fillUpload();
  fireEvent.click(screen.getByRole('button', { name: '添加技能入口' }));
  fireEvent.change(screen.getAllByLabelText('名称')[1]!, { target: { value: '保留草稿' } });
  fireEvent.click(screen.getAllByRole('button', { name: '移除入口信息' })[0]!);
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('保留草稿');
  expect((screen.getByLabelText('文件路径 1') as HTMLInputElement).value).toBe(metadata.entryPath);
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await screen.findByText('请为文件清单中的每个技能入口填写一份信息，入口路径须完全一致且不重复。');
  expect(pluginResourceManagementApi.submitPublication).not.toHaveBeenCalled();
});
it('freezes a failed ambiguous upload and retries identical bytes and idempotency key', async () => {
  const submitted = vi.fn();
  vi.mocked(pluginResourceManagementApi.submitPublication)
    .mockRejectedValueOnce(new Error('网络中断'))
    .mockResolvedValueOnce({ id: 'server-operation', status: 'queued' } as never);
  render(
    <ConfigProvider>
      <AppStorePublicationUpload open onCancel={vi.fn()} onSubmitted={submitted} />
    </ConfigProvider>
  );
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [new File(['# 技能'], 'SKILL.md'), new File(['notes'], 'notes.txt')] }
  });
  fireEvent.change(screen.getByLabelText('文件路径 1'), {
    target: { value: 'skills/demo/SKILL.md' }
  });
  fireEvent.change(screen.getByLabelText('文件路径 2'), {
    target: { value: 'skills/demo/notes.txt' }
  });
  fireEvent.change(screen.getByLabelText('入口路径'), { target: { value: metadata.entryPath } });
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: metadata.name } });
  fireEvent.change(screen.getByLabelText('版本'), { target: { value: metadata.label } });
  fireEvent.change(screen.getByLabelText('发布者'), { target: { value: metadata.publisherName } });
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await screen.findByText('网络中断');
  expect((screen.getByLabelText('名称') as HTMLInputElement).disabled).toBe(true);
  expect(submitted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试上传' }));
  await waitFor(() =>
    expect(submitted).toHaveBeenCalledWith(expect.objectContaining({ id: 'server-operation' }))
  );
  const calls = vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0]![0]).toEqual(calls[1]![0]);
  expect(calls[0]![0].files).toHaveLength(2);
});

function fillUpload() {
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [new File(['# Skill'], 'SKILL.md')] }
  });
  for (const [label, value] of [
    ['文件路径 1', metadata.entryPath],
    ['入口路径', metadata.entryPath],
    ['名称', metadata.name],
    ['版本', metadata.label],
    ['发布者', metadata.publisherName]
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
it.each(['closed', 'reopened', 'target-changed', 'source-changed'] as const)(
  'stops unsent preparation across %s and requires an explicit retry with the retained draft',
  async (boundary) => {
    const readers: FileReader[] = [];
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      readers.push(this);
    });
    const submitted = vi.fn();
    const view = (open: boolean, enterpriseId = 'enterprise-a', changedSource = false) => (
      <AppStorePublicationUpload
        open={open}
        enterpriseId={enterpriseId}
        source={
          boundary === 'source-changed'
            ? {
                publicationId: 'original-job',
                sourceId: changedSource
                  ? '01900000-0000-7000-8000-000000000002'
                  : '01900000-0000-7000-8000-000000000001',
                entryPaths: [metadata.entryPath],
                visibility: 'owner'
              }
            : undefined
        }
        onCancel={vi.fn()}
        onSubmitted={submitted}
      />
    );
    const rendered = render(view(true));
    fillUpload();
    fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
    await waitFor(() => expect(readers).toHaveLength(1));
    if (boundary === 'target-changed') rendered.rerender(view(true, 'enterprise-b'));
    else if (boundary === 'source-changed') rendered.rerender(view(true, 'enterprise-a', true));
    else {
      rendered.rerender(view(false));
      if (boundary === 'reopened') rendered.rerender(view(true));
    }
    await act(async () => {
      Object.defineProperty(readers[0], 'result', { value: 'data:text/plain;base64,IyBTa2lsbA==' });
      readers[0]!.dispatchEvent(new ProgressEvent('load'));
    });
    expect(pluginResourceManagementApi.submitPublication).not.toHaveBeenCalled();
    if (boundary === 'closed') rendered.rerender(view(true));
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe(metadata.name);
    vi.mocked(pluginResourceManagementApi.submitPublication).mockResolvedValue({
      id: 'operation'
    } as never);
    fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
    await waitFor(() => expect(readers).toHaveLength(2));
    await act(async () => {
      Object.defineProperty(readers[1], 'result', { value: 'data:text/plain;base64,IyBTa2lsbA==' });
      readers[1]!.dispatchEvent(new ProgressEvent('load'));
    });
    expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledTimes(1);
    expect(vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[0]![1]).toBe(
      boundary === 'target-changed' ? 'enterprise-b' : 'enterprise-a'
    );
    if (boundary === 'source-changed')
      expect(
        vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[0]![0].sourceId
      ).toBe('01900000-0000-7000-8000-000000000002');
  }
);
it('keeps an already sent request bound to its original target when the form becomes unavailable', async () => {
  let resolve!: (
    value: Awaited<ReturnType<typeof pluginResourceManagementApi.submitPublication>>
  ) => void;
  vi.mocked(pluginResourceManagementApi.submitPublication).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const submitted = vi.fn();
  const view = (open: boolean) => (
    <AppStorePublicationUpload
      open={open}
      enterpriseId="enterprise-a"
      onCancel={vi.fn()}
      onSubmitted={submitted}
    />
  );
  const rendered = render(view(true));
  fillUpload();
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await waitFor(() =>
    expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledTimes(1)
  );
  rendered.rerender(view(false));
  await act(async () => resolve({ id: 'sent-operation' } as never));
  expect(submitted).toHaveBeenCalledWith({ id: 'sent-operation' });
  expect(vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[0]![1]).toBe(
    'enterprise-a'
  );
});

it('keeps the selected source and explicit publication visibility in the frozen request', async () => {
  const source = {
    publicationId: 'old-job',
    sourceId: '01900000-0000-7000-8000-000000000001',
    entryPaths: [metadata.entryPath],
    visibility: 'owner' as const
  };
  vi.mocked(pluginResourceManagementApi.submitPublication).mockRejectedValue(new Error('网络中断'));
  render(
    <AppStorePublicationUpload open source={source} onCancel={vi.fn()} onSubmitted={vi.fn()} />
  );
  expect((screen.getByLabelText('入口路径') as HTMLInputElement).value).toBe(metadata.entryPath);
  fillUpload();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '可见范围' }));
  fireEvent.click(screen.getByText('公开'));
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await screen.findByText('网络中断');
  const payload = vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[0]![0];
  expect(payload.sourceId).toBe(source.sourceId);
  expect(payload.visibility).toBe('public');
  fireEvent.click(screen.getByRole('button', { name: '重试上传' }));
  await waitFor(() =>
    expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledTimes(2)
  );
  expect(vi.mocked(pluginResourceManagementApi.submitPublication).mock.calls[1]![0]).toEqual(
    payload
  );
});
