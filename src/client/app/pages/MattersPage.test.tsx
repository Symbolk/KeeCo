import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { MatterListResponse } from '@tlaic/shared/api';
import MattersPage from './MattersPage';
import MatterPage from './MatterPage';
import { readWorkingMatterSelection, workingMatterSelectionKey } from './matterRunSelection';

const mocks = vi.hoisted(() => ({
  status: 'authenticated',
  query: vi.fn(),
  refetch: vi.fn(),
  error: null as Error | null,
  data: { data: [] } as MatterListResponse,
  detail: vi.fn()
}));
vi.mock('@tlaic/shared/auth', () => ({
  useAuth: () => ({ status: mocks.status, user: { id: 'owner' } })
}));
vi.mock('@tlaic/shared/hooks', () => ({
  queryKeys: { matters: { all: ['self', 'matters'] } },
  useMatters: (params: unknown, options: unknown) => {
    mocks.query(params, options);
    return { data: mocks.data, error: mocks.error, isLoading: false, refetch: mocks.refetch };
  }
}));
vi.mock('./MatterDetails', () => ({
  MatterDetails: (props: {
    matterId: string;
    onBack: () => void;
    onContinue: (entry: unknown, context: unknown) => void;
  }) => {
    mocks.detail(props);
    return (
      <>
        <h2>详情 {props.matterId}</h2>
        <button onClick={props.onBack}>全部事项</button>
        <button
          onClick={() =>
            props.onContinue(
              { collaborationId: 'existing-collaboration', created: false },
              { matterId: props.matterId, referenceOnly: true }
            )
          }
        >
          继续处理
        </button>
      </>
    );
  }
}));

function Location() {
  const location = useLocation();
  return (
    <output aria-label="当前地址">
      {location.pathname}
      {location.search}
    </output>
  );
}
function page(initial = '/matters') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App>
        <MemoryRouter initialEntries={[initial]}>
          <Location />
          <Routes>
            <Route path="/matters" element={<MattersPage />} />
            <Route path="/matter" element={<MatterPage />} />
            <Route path="/" element={<div>消息输入区</div>} />
            <Route path="/session/:sessionId" element={<div>会话消息输入区</div>} />
          </Routes>
        </MemoryRouter>
      </App>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.status = 'authenticated';
  mocks.error = null;
  mocks.data = {
    data: [
      {
        matterId: 'matter-1',
        kind: 'general',
        title: '质量整改',
        description: '核对追溯链和检验结果',
        accountableOwner: { type: 'human', id: 'owner' },
        ownerDisplayName: '王工',
        state: 'blocked',
        factRevision: 1,
        rowVersion: 2,
        businessObjectRefs: [],
        policyRefs: [],
        closurePolicyRef: 'closure:manual-review',
        createdAt: '2026-09-05T08:00:00Z',
        updatedAt: '2026-09-06T08:00:00Z'
      }
    ],
    nextCursor: 'older-page'
  };
});
afterEach(cleanup);

it('restores filters from the URL and resets the cursor when the scope changes', () => {
  page('/matters?relationship=participating&state=blocked&keyword=质量');
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      relationship: 'participating',
      state: 'blocked',
      keyword: '质量',
      limit: 20
    }),
    expect.objectContaining({ enabled: true })
  );
  expect(screen.getByText('王工')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看更早事项' }));
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ cursor: 'older-page' }),
    expect.anything()
  );
  fireEvent.click(screen.getByRole('button', { name: '我负责' }));
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      relationship: 'owned',
      state: 'blocked',
      keyword: '质量',
      cursor: undefined
    }),
    expect.anything()
  );
});

it('submits search to the server instead of filtering a limited page locally', async () => {
  page('/matters?cursor=older-page');
  const input = screen.getByRole('searchbox', { name: '搜索事项' });
  fireEvent.change(input, { target: { value: '采购' } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
  await waitFor(() =>
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: '采购', cursor: undefined }),
      expect.anything()
    )
  );
});

it('opens a standalone detail and returns to the original filtered list', () => {
  page('/matters?relationship=owned&keyword=质量');
  fireEvent.click(screen.getByRole('link', { name: /质量整改/ }));
  expect(screen.getByText('详情 matter-1')).toBeTruthy();
  expect(mocks.detail).toHaveBeenLastCalledWith(
    expect.objectContaining({ matterId: 'matter-1', currentUserId: 'owner' })
  );
  fireEvent.click(screen.getByRole('button', { name: '全部事项' }));
  expect(screen.getByLabelText('当前地址').textContent).toBe(
    '/matters?relationship=owned&keyword=质量'
  );
});

it('opens a direct detail URL without requiring a current collaboration', () => {
  page('/matter?matterId=matter-shared');
  expect(screen.getByText('详情 matter-shared')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部事项' }));
  expect(screen.getByLabelText('当前地址').textContent).toBe('/matters');
});

it('takes a standalone matter into its conversation with the working matter already selected', () => {
  page('/matter?matterId=matter-shared');
  fireEvent.click(screen.getByRole('button', { name: '继续处理' }));
  expect(screen.getByLabelText('当前地址').textContent).toBe('/session/existing-collaboration');
  expect(
    readWorkingMatterSelection(workingMatterSelectionKey('owner', 'existing-collaboration'))
  ).toEqual({ matterId: 'matter-shared', referenceOnly: true });
  sessionStorage.clear();
});

it('shows a retryable failure without misreporting an empty collection', () => {
  mocks.error = new Error('offline');
  page();
  expect(screen.getByText('事项暂时无法加载')).toBeTruthy();
  expect(screen.queryByRole('list', { name: '事项列表' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
});

it('does not query or display matter data for a signed-out visitor', () => {
  mocks.status = 'guest';
  page();
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ enabled: false })
  );
  expect(screen.getByText('登录后查看你负责和参与的事项')).toBeTruthy();
  expect(screen.queryByText('质量整改')).toBeNull();
});
