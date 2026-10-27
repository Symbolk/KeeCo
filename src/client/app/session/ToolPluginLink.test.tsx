import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AuthContext } from '../../shared/auth/AuthContext';
import type { ExecutionPluginCatalogItemView } from '../../shared/api/types';
import { toolPluginHref } from './ToolPluginLink';
import RunTree from './RunTree';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../shared/api/client', async (original) => ({
  ...(await original<typeof import('../../shared/api/client')>()),
  apiGet: api.get
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const catalogItem = (packageKey = 'keeco-data', sourceNamespace = 'keeco-data') =>
  ({
    abilities: [{ id: 'data.ingest', kind: 'tool' }],
    cordisDocument: { product: { packageKey, sourceNamespace } }
  }) as ExecutionPluginCatalogItemView;

it('links only a unique exact capability owner, never a similar name or ambiguous catalog', () => {
  expect(toolPluginHref('data.ingest', [catalogItem()])).toBe(
    '/market/plugin?id=keeco-data&sourceId=keeco-data'
  );
  expect(toolPluginHref('data.query', [catalogItem()])).toBeUndefined();
  expect(
    toolPluginHref('data.ingest', [catalogItem(), catalogItem('another', 'enterprise')])
  ).toBeUndefined();
  expect(toolPluginHref('data.ingest', [])).toBeUndefined();
});

function Location() {
  const location = useLocation();
  return (
    <output>
      {location.pathname}
      {location.search}|{location.state?.marketReturnTo?.pathname}
    </output>
  );
}
it('keeps plugin navigation separate from disclosure and carries the session return path', async () => {
  api.get.mockResolvedValue({ items: [catalogItem()] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider
        value={{
          user: null,
          status: 'authenticated',
          login: vi.fn(),
          activateLogin: vi.fn(),
          completeExternalLogin: vi.fn(),
          refreshUser: vi.fn(),
          logout: vi.fn()
        }}
      >
        <MemoryRouter initialEntries={['/session/s1']}>
          <RunTree
            item={{
              itemId: 'call:1',
              sessionId: 's1',
              kind: 'call',
              parentItemId: null,
              revision: 1,
              throughCursor: '1',
              audience: 'members',
              payload: {
                tool: 'data.ingest',
                status: 'succeeded',
                toolDisplay: {
                  provider: 'DataMind',
                  operation: '接入指定资料',
                  name: '接入指定资料'
                }
              }
            }}
          />
          <Location />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const link = await screen.findByRole('link', { name: 'DataMind' });
  expect(link.closest('button')).toBeNull();
  const toggle = screen.getByRole('button', { name: /DataMind · 接入指定资料/ });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('status').textContent).toBe('/session/s1|');
  fireEvent.click(toggle);
  fireEvent.click(link);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('status').textContent).toBe(
    '/market/plugin?id=keeco-data&sourceId=keeco-data|/session/s1'
  );
  client.clear();
});
