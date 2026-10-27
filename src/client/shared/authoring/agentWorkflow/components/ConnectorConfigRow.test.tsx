import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorConfigRow } from './ConnectorConfigRow';
import { createInitialAgentSpec } from '../model/agentDraftFactory';

const state = vi.hoisted(() => ({ provider: 'http-request' }));
const accountId = '019a1234-1234-7123-8123-123456789abc';
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { id: 'owner', tenantId: 'personal' } })
}));
vi.mock('@keeco/shared/api', () => ({
  apiCommand: vi.fn(),
  apiGet: async (url: string) =>
    url.endsWith('/connectors')
      ? {
          connectors: [
            {
              connectorId: state.provider,
              kind: 'service',
              title: state.provider === 'http-request' ? 'HTTP Request' : 'GitHub',
              operations: [{ id: 'get', title: '读取' }]
            }
          ]
        }
      : {
          connections: [
            {
              connectionId: accountId,
              connectorId: state.provider,
              kind: 'service',
              accountLabel: '研究资料',
              status: 'revoked',
              grantedOperations: ['get']
            }
          ]
        }
}));
afterEach(() => {
  cleanup();
  state.provider = 'http-request';
});

it('shows a revoked binding and removes only its reference from the draft', async () => {
  const initial = {
    ...createInitialAgentSpec({
      key: 'review',
      name: 'Review',
      goal: 'Review references',
      sandbox: false
    }),
    connectorBindings: [
      { connectorId: 'http-request', connectionId: accountId, operations: ['get'] }
    ]
  };
  function Editor() {
    const [spec, setSpec] = useState(initial);
    return (
      <>
        <ConnectorConfigRow spec={spec} onChange={(next) => setSpec(next as typeof initial)} />
        <output data-testid="draft">{JSON.stringify(spec)}</output>
      </>
    );
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Editor />
    </QueryClientProvider>
  );
  expect(await screen.findByText('授权已失效')).toBeTruthy();
  expect(screen.getByText(/研究资料/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '移除插件账号 http-request' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  expect(JSON.parse(screen.getByTestId('draft').textContent!).connectorBindings).toBeUndefined();
  expect(JSON.parse(screen.getByTestId('draft').textContent!).metadata.name).toEqual(
    initial.metadata.name
  );
});

it('allows connecting GitHub when the HTTP connector is not installed', async () => {
  state.provider = 'github';
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ConnectorConfigRow
        spec={createInitialAgentSpec({
          key: 'review',
          name: 'Review',
          goal: 'Review',
          sandbox: false
        })}
        onChange={vi.fn()}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: '选择插件账号' }));
  fireEvent.click(await screen.findByRole('button', { name: '连接 GitHub' }));
  await screen.findByRole('button', { name: '返回账号列表' });
  expect(screen.queryByLabelText('访问令牌')).toBeNull();
});
