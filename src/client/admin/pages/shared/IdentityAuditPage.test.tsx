import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { auditApi } from '@keeco/shared/api';
import IdentityAuditPage from './IdentityAuditPage';
vi.mock('@keeco/shared/api', () => ({ auditApi: { center: vi.fn(), tenant: vi.fn() } }));

it('uses the matching authority, preserves page filters and recovers after a failed next page', async () => {
  const tenant = vi.mocked(auditApi.tenant);
  tenant
    .mockResolvedValueOnce({
      data: [{ id: '1', action: 'user.change', createdAt: '2026-11-01T00:00:00Z' }],
      hasMore: true
    })
    .mockRejectedValueOnce(new Error('query unavailable'))
    .mockResolvedValue({
      data: [{ id: '2', action: 'user.change', createdAt: '2026-11-01T00:00:00Z' }],
      hasMore: false
    });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/tenant/audit?tid=tenant-a&auditAction=user.change']}>
      <QueryClientProvider client={client}>
        <IdentityAuditPage scope="tenant" />
      </QueryClientProvider>
    </MemoryRouter>
  );
  await screen.findByRole('button', { name: /user.change/ });
  expect(auditApi.center).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('query unavailable');
  expect(tenant).toHaveBeenLastCalledWith({ limit: 50, offset: 50, action: 'user.change' });
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(screen.queryByText('query unavailable')).toBeNull());
  expect(screen.getByRole('button', { name: '下一页' }).hasAttribute('disabled')).toBe(true);
  client.clear();
});

it('opens read-only evidence, then applies both parts of a resource filter and resets paging', async () => {
  const center = vi.mocked(auditApi.center);
  center.mockResolvedValue({
    data: [
      {
        id: 'record-52',
        action: 'identity.member.create',
        resourceType: 'member',
        resourceId: 'member-11',
        createdAt: '2026-11-01T00:00:00Z'
      }
    ],
    hasMore: false
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/platform/audit?auditOffset=50']}>
      <QueryClientProvider client={client}>
        <IdentityAuditPage scope="platform" />
      </QueryClientProvider>
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('button', { name: /identity.member.create/ }));
  const drawer = await screen.findByRole('dialog');
  expect(drawer.textContent).toContain('record-52');
  expect(drawer.textContent).toContain('未记录');
  fireEvent.click(screen.getByRole('button', { name: '按此对象筛选' }));
  await waitFor(() =>
    expect(center).toHaveBeenLastCalledWith({
      limit: 50,
      offset: 0,
      resourceType: 'member',
      resourceId: 'member-11'
    })
  );
  expect((screen.getByLabelText('对象 ID') as HTMLInputElement).value).toBe('member-11');
  client.clear();
});
