import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionConversationTitle } from './SessionProjectTitle';

vi.mock('@keeco/plugins/projects/client/projectApi', () => ({
  getProject: async () => ({ project: { name: '产品发布' } }),
  projectManagementHref: (id: string) => '/projects?project=' + id
}));
afterEach(cleanup);
it('shows the owning project link and the current session when viewing a conversation', async () => {
  const view = render(
    <MemoryRouter>
      <SessionConversationTitle projectId="project" title="发布检查" />
    </MemoryRouter>
  );
  expect((await screen.findByRole('link', { name: '产品发布' })).getAttribute('href')).toBe(
    '/projects?project=project'
  );
  expect(screen.getByRole('heading', { name: '发布检查' })).toBeTruthy();
  view.rerender(
    <MemoryRouter>
      <SessionConversationTitle projectId="project" title={undefined} />
    </MemoryRouter>
  );
  expect(screen.getByRole('link', { name: '产品发布' })).toBeTruthy();
  expect(screen.queryByRole('heading')).toBeNull();
});
