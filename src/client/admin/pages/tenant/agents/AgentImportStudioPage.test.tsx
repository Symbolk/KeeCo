import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AgentImportStudioPage from './AgentImportStudioPage';

vi.mock('./OciStudioPage', () => ({ default: () => null }));
afterEach(cleanup);

function Destination() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}

it('does not invite file selection or submission for unavailable source imports', () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/tenant/agent/source-studio?tid=tenant-a']}>
      <Routes>
        <Route path="/tenant/agent/source-studio" element={<AgentImportStudioPage kind="source" />} />
        <Route path="/tenant/agent" element={<Destination />} />
      </Routes>
    </MemoryRouter>
  );

  expect(screen.getByText('源代码包导入尚未开放')).toBeTruthy();
  expect(container.querySelector('form')).toBeNull();
  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(screen.queryByRole('button', { name: '继续' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回智能体管理' }));
  expect(screen.getByText('/tenant/agent?tid=tenant-a')).toBeTruthy();
});
