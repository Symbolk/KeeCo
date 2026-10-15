import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import OfficePage from './OfficePage';
const api = vi.hoisted(() => ({ office: vi.fn() }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'owner', tenantId: 'personal' } })
}));
vi.mock('../../shared/api/office', () => ({ invokeOffice: api.office }));
vi.mock('../session/SessionPage', () => ({
  default: ({ workspace }: { workspace: string }) => (
    <section aria-label="共同办公会话">{workspace}</section>
  )
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('opens the shared Agent and document workspace without requiring a model', async () => {
  api.office.mockResolvedValue({ result: {} });
  render(
    <MemoryRouter initialEntries={['/office']}>
      <OfficePage />
    </MemoryRouter>
  );
  expect((await screen.findByLabelText('共同办公会话')).textContent).toBe('office');
  expect(api.office).toHaveBeenCalledExactlyOnceWith('capabilities', {});
});
it('keeps the retry gate when the Office service is unavailable', async () => {
  api.office.mockRejectedValueOnce(Error('plugin disabled')).mockResolvedValue({ result: {} });
  render(
    <MemoryRouter>
      <OfficePage />
    </MemoryRouter>
  );
  await screen.findByText('Office 工作台暂不可用');
  expect(screen.queryByLabelText('共同办公会话')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新连接' }));
  await screen.findByLabelText('共同办公会话');
});
