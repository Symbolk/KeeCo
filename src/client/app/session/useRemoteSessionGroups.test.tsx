import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../../shared/auth/AuthContext';
import { useRemoteSessionGroups, type RemoteSessionGroup } from './useRemoteSessionGroups';

const apiCommandMock = vi.hoisted(() => vi.fn());
vi.mock('../../shared/api', () => ({ apiCommand: apiCommandMock }));
afterEach(cleanup);

const authValue: AuthContextValue = {
  user: {
    id: 'user-1',
    accountId: 'account-1',
    name: 'User',
    email: 'user@example.com',
    roles: []
  },
  status: 'authenticated',
  login: vi.fn(),
  activateLogin: vi.fn(),
  completeExternalLogin: vi.fn(),
  refreshUser: vi.fn(),
  logout: vi.fn()
};

function group(label: string): RemoteSessionGroup {
  return { deviceId: label, pairingId: 'pair-1', label, state: 'available', sessions: [] };
}

function Probe({ refresh = 0 }: { refresh?: number }) {
  const query = useRemoteSessionGroups(refresh);
  return (
    <output>
      {`${query.isPending ? 'pending' : 'ready'}:${query.data?.groups[0]?.label ?? 'none'}`}
    </output>
  );
}

let qc: QueryClient;
beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  apiCommandMock.mockReset();
});
function mount(refresh: number) {
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={authValue}>
        <Probe refresh={refresh} />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

it('fetches the directory once for a stable subject at refresh 0', async () => {
  apiCommandMock.mockResolvedValue({ groups: [group('device-a')] });
  mount(0);
  expect(await screen.findByText('ready:device-a')).toBeTruthy();
  expect(apiCommandMock).toHaveBeenCalledTimes(1);
});

it('refetches in the background on refresh changes without flashing the pending row', async () => {
  let release!: (groups: RemoteSessionGroup[]) => void;
  apiCommandMock
    .mockResolvedValueOnce({ groups: [group('device-a')] })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = (groups) => resolve({ groups });
        })
    );
  const view = mount(0);
  expect(await screen.findByText('ready:device-a')).toBeTruthy();

  view.rerender(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={authValue}>
        <Probe refresh={1} />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  // The second fetch is still in flight, yet the previous directory must stay
  // rendered instead of dropping back to the pending row.
  expect(screen.getByText('ready:device-a')).toBeTruthy();
  expect(apiCommandMock).toHaveBeenCalledTimes(2);

  await act(async () => {
    release([group('device-b')]);
  });
  expect(await screen.findByText('ready:device-b')).toBeTruthy();
});
