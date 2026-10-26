import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { defaultCompanionSettings } from '@keeco/contracts';
import { CompanionExecutionAccess } from './CompanionExecutionAccess';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { accountId: 'account' } }) }));
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));
afterEach(() => {
  cleanup();
  request.mockReset();
});
const ids = [
  'agent.capabilities',
  'agent.plan',
  'agent.finish',
  'agent.result',
  'session.question',
  'agenda.events.read',
  'agenda.events.create'
];
function mount(fail = false) {
  let enabled = false;
  let policy = {
    record: { accountId: 'account', revision: 3, settings: defaultCompanionSettings() },
    runtime: { state: 'disabled' }
  };
  request.mockImplementation(
    async (path: string, options?: { body?: unknown; method?: string }) => {
      if (path.endsWith('/capability-authorizations'))
        return {
          capabilities: [...ids, 'project.create'].map((id) => ({
            id,
            enabled,
            settingsRevision: 4,
            definitionDigest: `digest:${id}`,
            registered: true
          }))
        };
      if (path.endsWith('/capability-settings/batch')) {
        if (fail) throw new Error('conflict');
        enabled = true;
        return {};
      }
      if (options?.method === 'POST') {
        policy = {
          ...policy,
          record: {
            ...policy.record,
            revision: 4,
            settings: (options.body as { settings: ReturnType<typeof defaultCompanionSettings> })
              .settings
          }
        };
      }
      return policy;
    }
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CompanionExecutionAccess />
    </QueryClientProvider>
  );
}
it('obtains only the reviewed basic/calendar definitions, then saves the companion policy', async () => {
  mount();
  await waitFor(() => expect(screen.getByText('任务执行已暂停')).toBeTruthy());
  fireEvent.click(screen.getByText('任务执行已暂停'));
  fireEvent.click(await screen.findByRole('button', { name: '允许处理 KeeCo 日程' }));
  await screen.findByText('已允许处理 KeeCo 日程');
  const batch = request.mock.calls.find(([path]) =>
    path.endsWith('/capability-settings/batch')
  )?.[1].body;
  expect(batch.items.map((item: { capability: string }) => item.capability)).toEqual(ids);
  expect(batch.items[0]).toEqual({
    capability: ids[0],
    revision: 4,
    definitionDigest: `digest:${ids[0]}`
  });
  const write = request.mock.calls.find(
    ([path, options]) => path.endsWith('/personal-companion/settings') && options?.method === 'POST'
  );
  expect(write?.[1].body).toMatchObject({
    expectedRevision: 3,
    settings: { enabled: true, delegatedTools: ['agenda.events.read', 'agenda.events.create'] }
  });
});
it('keeps the execution pause when the account authorization cannot be saved', async () => {
  mount(true);
  await waitFor(() => expect(screen.getByText('任务执行已暂停')).toBeTruthy());
  fireEvent.click(screen.getByText('任务执行已暂停'));
  fireEvent.click(await screen.findByRole('button', { name: '允许处理 KeeCo 日程' }));
  await screen.findByRole('alert');
  expect(
    request.mock.calls.some(
      ([path, options]) =>
        path.endsWith('/personal-companion/settings') && options?.method === 'POST'
    )
  ).toBe(false);
  expect(screen.queryByText('已允许处理 KeeCo 日程')).toBeNull();
});
