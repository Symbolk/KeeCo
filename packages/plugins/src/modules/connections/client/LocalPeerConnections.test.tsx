import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { LocalPeerConnections } from './LocalPeerConnections';

const api = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: api }));
vi.mock('./usePeerSessionDirectory', () => ({
  usePeerSessionDirectory: () => ({
    enabled: true,
    refreshDevice: vi.fn(),
    data: {
      groups: [
        { deviceId: 'a', label: '电脑', state: 'available', sessions: [{ id: 's' }] },
        {
          deviceId: 'b',
          label: '手机',
          state: 'available',
          sessionsState: 'not-shared',
          sessions: []
        }
      ]
    }
  })
}));

it('keeps inbound/outbound sharing separate and scopes connection checks to their device', async () => {
  let fail!: (error: Error) => void;
  api.mockImplementation((url: string, options?: { body?: { pairingId?: string } }) => {
    if (url.endsWith('/status'))
      return Promise.resolve({
        available: true,
        listener: 'listening',
        device: { label: '本机' },
        pairs: ['a', 'b'].map((id) => ({
          id,
          peerDeviceId: id,
          label: id === 'a' ? '电脑' : '手机',
          state: 'paired',
          acknowledged: true,
          grants: []
        }))
      });
    if (url.endsWith('/check-connection') && options?.body?.pairingId === 'a')
      return new Promise((_resolve, reject) => {
        fail = reject;
      });
    return Promise.resolve({});
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <LocalPeerConnections />
      </QueryClientProvider>
    </MemoryRouter>
  );
  try {
    const a = within(await screen.findByRole('article', { name: '电脑' }));
    const b = within(screen.getByRole('article', { name: '手机' }));
    for (const article of screen.getAllByRole('article'))
      article.querySelector('details')!.open = true;
    expect(a.getByRole('link', { name: '查看会话 · 1' }).getAttribute('href')).toBe(
      '/?homeDevice=a'
    );
    expect(a.getByText('我可访问')).toBeTruthy();
    expect(a.getByText('共享给此设备')).toBeTruthy();
    expect(a.getByText('未允许此设备访问本机内容')).toBeTruthy();
    expect(b.getByText('此设备尚未向本机共享会话')).toBeTruthy();
    fireEvent.click(a.getByRole('button', { name: '更多操作' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '检查连接' }));
    expect(a.getByRole('button', { name: '正在检查…' }).hasAttribute('disabled')).toBe(true);
    expect(b.getByRole('button', { name: '更多操作' }).hasAttribute('disabled')).toBe(false);
    await act(async () => {
      fail(new Error('电脑无法连接'));
    });
    expect(await a.findByRole('alert')).toHaveProperty('textContent', '电脑无法连接');
    expect(b.queryByRole('alert')).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});
