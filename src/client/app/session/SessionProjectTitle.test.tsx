import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProjectTitle } from './SessionProjectTitle';

vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  getProject: async () => ({ project: { name: '产品发布' } }),
  projectHref: (id: string) => '/session?project=' + id
}));
afterEach(cleanup);
it('shows only the project title with navigation to its project', async () => {
  render(
    <MemoryRouter>
      <SessionProjectTitle projectId="project" />
    </MemoryRouter>
  );
  expect((await screen.findByRole('link', { name: '产品发布' })).getAttribute('href')).toBe(
    '/session?project=project'
  );
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByRole('button', { name: '切换项目会话' })).toBeNull();
});
