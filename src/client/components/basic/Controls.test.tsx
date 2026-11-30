import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Button, CopyButton, IconButton, PrimaryActionButton, SaveButton } from './Controls';
import { copyTextToClipboard } from './copyText';

vi.mock('./copyText', () => ({ copyTextToClipboard: vi.fn() }));
afterEach(() => vi.resetAllMocks());
it('outlines independent commands by default and honors an explicit outline', () => {
  render(
    <>
      <Button>验证配置</Button>
      <Button type="default">编辑配置</Button>
      <Button variant="outlined" danger>
        撤销授权
      </Button>
    </>
  );
  const verify = screen.getByRole('button', { name: '验证配置' });
  expect(verify.classList.contains('ant-btn-variant-outlined')).toBe(true);
  expect(verify.classList.contains('ant-btn-color-default')).toBe(true);
  expect(
    screen.getByRole('button', { name: '编辑配置' }).classList.contains('ant-btn-variant-outlined')
  ).toBe(true);
  const revoke = screen.getByRole('button', { name: '撤销授权' });
  expect(revoke.classList.contains('ant-btn-variant-outlined')).toBe(true);
  expect(revoke.classList.contains('ant-btn-dangerous')).toBe(true);
});

it('resolves explicit, inline, icon and navigation appearances', () => {
  render(
    <>
      <Button type="text">返回</Button>
      <Button inline>取消编辑</Button>
      <Button type="dashed">添加条目</Button>
      <Button href="/docs">说明文档</Button>
      <SaveButton />
      <SaveButton variant="solid">保存组合</SaveButton>
      <SaveButton variant="text">保存草稿</SaveButton>
      <Button type="primary">提交</Button>
      <Button type="primary" variant="solid">
        登录
      </Button>
      <Button type="primary" danger>
        危险操作
      </Button>
      <IconButton label="复制链接" icon={<span />} />
      <Button role="tab">预览</Button>
    </>
  );
  expect(screen.getByRole('button', { name: '返回' }).classList.contains('ant-btn-text')).toBe(
    true
  );
  for (const name of ['取消编辑', '复制链接'])
    expect(screen.getByRole('button', { name }).classList.contains('ant-btn-variant-text')).toBe(
      true
    );
  expect(
    screen.getByRole('button', { name: '添加条目' }).classList.contains('ant-btn-variant-dashed')
  ).toBe(true);
  expect(screen.getByRole('tab', { name: '预览' }).classList.contains('ant-btn-variant-text')).toBe(
    true
  );
  const link = screen.getByRole('link', { name: '说明文档' });
  expect(link.getAttribute('href')).toBe('/docs');
  expect(link.classList.contains('ant-btn-variant-link')).toBe(true);
  expect(
    screen.getByRole('button', { name: '保存' }).classList.contains('ant-btn-variant-outlined')
  ).toBe(true);
  expect(
    screen.getByRole('button', { name: '保存草稿' }).classList.contains('ant-btn-variant-text')
  ).toBe(true);
  for (const name of ['保存组合', '提交']) {
    const button = screen.getByRole('button', { name });
    expect(button.classList.contains('ant-btn-color-primary')).toBe(true);
    expect(button.classList.contains('ant-btn-variant-solid')).toBe(true);
  }
  const danger = screen.getByRole('button', { name: '危险操作' });
  expect(danger.classList.contains('ant-btn-color-dangerous')).toBe(true);
  expect(danger.classList.contains('ant-btn-variant-solid')).toBe(true);
  expect(screen.getByRole('button', { name: '复制链接' }).getAttribute('title')).toBe('复制链接');
  expect(
    screen.getByRole('button', { name: '登录' }).classList.contains('ant-btn-variant-solid')
  ).toBe(true);
  expect(
    screen.getByRole('button', { name: '登录' }).classList.contains('ant-btn-color-primary')
  ).toBe(true);
});
it('reports copy success only after the clipboard succeeds', async () => {
  vi.mocked(copyTextToClipboard).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const onCopyError = vi.fn(),
    onCopied = vi.fn();
  render(<CopyButton value="copy me" onCopied={onCopied} onCopyError={onCopyError} />);
  fireEvent.click(screen.getByRole('button', { name: '复制' }));
  await waitFor(() => expect(onCopyError).toHaveBeenCalledOnce());
  expect(onCopied).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '复制' }).classList.contains('ant-btn-loading')).toBe(
      false
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '复制' }));
  await screen.findByRole('button', { name: '已复制' });
  expect(onCopied).toHaveBeenCalledOnce();
});

it('does not claim a new value was copied when an earlier copy finishes', async () => {
  let finish!: (copied: boolean) => void;
  vi.mocked(copyTextToClipboard).mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const onCopied = vi.fn();
  const view = render(<CopyButton value="old value" onCopied={onCopied} />);
  fireEvent.click(screen.getByRole('button', { name: '复制' }));
  view.rerender(<CopyButton value="new value" onCopied={onCopied} />);
  finish(true);
  await waitFor(() => expect(onCopied).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button', { name: '已复制' })).toBeNull();
});

it('keeps explicit primary actions submit-capable and suppresses pending or disabled clicks', () => {
  const click = vi.fn();
  const view = render(
    <PrimaryActionButton htmlType="submit" onClick={click}>
      继续
    </PrimaryActionButton>
  );
  const button = screen.getByRole('button', { name: /继续/ });
  expect(button.getAttribute('type')).toBe('submit');
  expect(button.classList.contains('ant-btn-variant-solid')).toBe(true);
  fireEvent.click(button);
  expect(click).toHaveBeenCalledTimes(1);
  view.rerender(
    <PrimaryActionButton loading onClick={click}>
      继续
    </PrimaryActionButton>
  );
  fireEvent.click(screen.getByRole('button', { name: /继续/ }));
  view.rerender(
    <PrimaryActionButton disabled onClick={click}>
      继续
    </PrimaryActionButton>
  );
  fireEvent.click(screen.getByRole('button', { name: /继续/ }));
  expect(click).toHaveBeenCalledTimes(1);
});

it('keeps the action name stable while loading and after the indicator leaves', () => {
  const view = render(<Button loading>创建并使用</Button>);
  expect(screen.getByRole('button', { name: '创建并使用' }).getAttribute('aria-busy')).toBe('true');
  expect(screen.queryByRole('img', { name: 'loading' })).toBeNull();
  view.rerender(<Button loading={false}>创建并使用</Button>);
  expect(screen.getByRole('button', { name: '创建并使用' }).getAttribute('aria-busy')).toBe(
    'false'
  );
  view.rerender(
    <Button loading={{ delay: 0, icon: <span role="img" aria-label="spinner" /> }}>
      创建并使用
    </Button>
  );
  expect(screen.getByRole('button', { name: '创建并使用' })).toBeTruthy();
  expect(screen.queryByRole('img', { name: 'spinner' })).toBeNull();
});
