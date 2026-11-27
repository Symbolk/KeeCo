import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PlatformFeedback from './PlatformFeedback';

const sharedMock = vi.hoisted(() => ({
  useSubmitFeedback: vi.fn()
}));

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useSubmitFeedback: sharedMock.useSubmitFeedback
  };
});

describe('PlatformFeedback', () => {
  const mutateAsync = vi.fn();

  beforeEach(() => {
    mutateAsync.mockClear();
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    mutateAsync.mockResolvedValue({});
    sharedMock.useSubmitFeedback.mockReturnValue({
      mutateAsync,
      isPending: false
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens the feedback modal from the card entry', async () => {
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/market/agents']}>
          <PlatformFeedback variant="card" />
        </MemoryRouter>
      </AntdApp>
    );

    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    expect(await screen.findByText('扫码打开当前平台入口')).toBeTruthy();
    expect(screen.getByPlaceholderText('例如：希望首页支持常用能力置顶')).toBeTruthy();
  });

  it('opens when controlled by a host entry point', async () => {
    const onOpenChange = vi.fn();
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/market/agents']}>
          <PlatformFeedback variant="host" open onOpenChange={onOpenChange} />
        </MemoryRouter>
      </AntdApp>
    );

    expect(await screen.findByText('扫码打开当前平台入口')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it.each([
    {
      title: '   ',
      description: 'A detailed description',
      error: '请输入反馈主题'
    },
    {
      title: 'Search feedback',
      description: '        ',
      error: '请说明反馈内容'
    },
    {
      title: 'Search feedback',
      description: '   short    ',
      error: '反馈说明至少 8 个字符'
    }
  ])('validates feedback after trimming input ($error)', async ({ title, description, error }) => {
    render(
      <AntdApp>
        <MemoryRouter>
          <PlatformFeedback variant="host" open />
        </MemoryRouter>
      </AntdApp>
    );

    fireEvent.change(await screen.findByLabelText('反馈主题'), { target: { value: title } });
    fireEvent.change(screen.getByLabelText('反馈说明'), { target: { value: description } });
    fireEvent.click(screen.getByRole('button', { name: '提交' }));

    expect(await screen.findByText(error)).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('submits valid feedback with surrounding whitespace removed', async () => {
    render(
      <AntdApp>
        <MemoryRouter>
          <PlatformFeedback variant="host" open />
        </MemoryRouter>
      </AntdApp>
    );

    fireEvent.change(await screen.findByLabelText('反馈主题'), {
      target: { value: '  Search feedback  ' }
    });
    fireEvent.change(screen.getByLabelText('反馈说明'), {
      target: { value: '  A detailed description  ' }
    });
    fireEvent.click(screen.getByRole('button', { name: '提交' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledOnce());
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Search feedback',
        description: expect.stringMatching(/\n\nA detailed description$/)
      })
    );
  });
});
