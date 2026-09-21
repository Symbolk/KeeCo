import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PlatformFeedback from './PlatformFeedback';

const sharedMock = vi.hoisted(() => ({
  useCreateAaasAgentRequest: vi.fn()
}));

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    useCreateAaasAgentRequest: sharedMock.useCreateAaasAgentRequest
  };
});

describe('PlatformFeedback', () => {
  const mutateAsync = vi.fn();

  beforeEach(() => {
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
    sharedMock.useCreateAaasAgentRequest.mockReturnValue({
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
});
