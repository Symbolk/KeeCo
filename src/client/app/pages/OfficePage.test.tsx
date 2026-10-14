import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import OfficePage from './OfficePage';
const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), office: vi.fn() }));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  apiQuery: api.read,
  apiRequest: api.write
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'server-owner', tenantId: 'server-personal' }
  })
}));
vi.mock('../../shared/api/office', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/api/office')>()),
  invokeOffice: api.office
}));
vi.mock('../../shared/agent/OfficePreview', () => ({
  OfficePreviewSurface: ({ documentId, name }: { documentId: string; name: string }) => (
    <div aria-label="实际文档编辑器" data-document-id={documentId}>
      {name}
    </div>
  )
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

it('opens a new Office tab and creates a spreadsheet without requiring a model', async () => {
  api.office.mockResolvedValue({ result: {} });
  const entry = {
    id: 'server-xlsx',
    kind: 'document',
    name: '新建Excel 工作簿.xlsx',
    mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sizeBytes: 1000,
    version: 1,
    updatedAt: ''
  };
  api.read.mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/entry')
        ? entry
        : { directoriesReady: true, ancestors: [], hasMore: false, data: [] }
    )
  );
  api.write.mockResolvedValue({ id: entry.id });
  render(
    <MemoryRouter initialEntries={['/office']}>
      <OfficePage />
    </MemoryRouter>
  );
  await screen.findByRole('tab', { name: '新标签页' });
  fireEvent.click(screen.getByRole('button', { name: /Excel 工作簿/ }));
  fireEvent.click(screen.getByRole('button', { name: '创建' }));
  const editor = await screen.findByLabelText('实际文档编辑器');
  expect(editor.getAttribute('data-document-id')).toBe(entry.id);
  expect(api.office).toHaveBeenCalledExactlyOnceWith('capabilities', {});
  expect(api.write).toHaveBeenCalledWith('/api/v1/files/operations', {
    body: { action: 'create-file', parentId: null, name: entry.name }
  });
});

it('shows plugin unavailability and only opens the workbench after a successful retry', async () => {
  api.office.mockRejectedValueOnce(Error('plugin disabled')).mockResolvedValue({ result: {} });
  api.read.mockResolvedValue({ directoriesReady: true, ancestors: [], hasMore: false, data: [] });
  render(
    <MemoryRouter>
      <OfficePage />
    </MemoryRouter>
  );
  await screen.findByText('Office 工作台暂不可用');
  expect(screen.queryByRole('tab', { name: '新标签页' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新连接' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: '新标签页' })).toBeTruthy());
});
